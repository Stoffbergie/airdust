// @effect-diagnostics globalDate:off
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ParsedChatMessage } from "../../chat/messages/chatMessage.ts";
import {
  buildChatContainerId,
  isChatContainerActive,
} from "../../chat/store/list/chatContainerStore.ts";
import { SELF_FLAG } from "../../chat/store/list/shownInChannel.ts";
import {
  buildChatMessageId,
  CAME_WITH_THREAD_SQL,
  type ChatMessageTarget,
  findMissingChatMessages,
} from "../../chat/store/messages/chatMessageStore.ts";
import type { ChatConversationRef } from "../../chat/sync/chatDriver.ts";
import { classifyChatProblem } from "../../chat/sync/chatProblem.ts";
import {
  fetchSlackThreadReplies,
  type SlackApiDeps,
  type SlackThreadPage,
  type SlackWorkspaceSession,
} from "../slackApi.ts";
import { toSlackTs } from "./slackMessage.ts";

const MAX_THREADS_PER_DOWNLOAD = 5;
const NEWEST_REPLIES_READ_AGAIN = 1800;
const REFUSED_THREAD_REST_MS = 10 * 60_000;
const LATE_REPLY_MARGIN_MS = 60_000;
const SETTLED_THREAD_REST_MS = 10 * 60_000;
const REACTIONS_EXPECTED_MS = 86_400_000;

/** How far a thread was read that has more replies than one download fetches. */
interface LongThreadRead {
  readonly readToTs: string;
  readonly isComplete: boolean;
  readonly repliesAtStart: string | undefined;
}

/** What it takes to read the threads of one channel. */
export interface SlackChannelReader {
  readonly store: StoreDb;
  readonly session: SlackWorkspaceSession;
  readonly channel: ChatConversationRef;
  readonly deps?: SlackApiDeps | undefined;
}

interface StaleThread {
  readonly root: ParsedChatMessage;
  readonly longRead: LongThreadRead | undefined;
  readonly continues: boolean;
}

/** One part of a thread, with the message it hangs under. */
export interface FetchedSlackThreadPage extends SlackThreadPage {
  readonly parentExternalId: string;
  readonly repliesAtStart: string | undefined;
  /** What Slack said about the replies, unless the newest may still be on its way. */
  readonly settledReplies?: string | undefined;
  /** True when read only to find an older attachment, so a newer sync cursor stays put. */
  readonly isOlderLookup?: boolean | undefined;
}

/** A thread that was read to its end, and what was known about it then. */
interface SettledThread {
  readonly replies: string;
  readonly readAtMs: number;
}

interface StaleThreadPages {
  readonly pages: ReadonlyArray<FetchedSlackThreadPage>;
  /** False while more of these threads still have to be read. */
  readonly isCaughtUp: boolean;
}

const longThreads = new WeakMap<SlackWorkspaceSession, Map<string, LongThreadRead>>();
const refusedAtMs = new Map<string, number>();
const settledThreads = new Map<string, SettledThread>();

function buildMessageId(reader: SlackChannelReader, externalId: string): string {
  return buildChatMessageId(
    {
      source: "slack",
      accountId: reader.session.accountId,
      containerExternalId: reader.channel.externalId,
    },
    externalId,
  );
}

function findLongThreadRead(
  reader: SlackChannelReader,
  rootExternalId: string,
): LongThreadRead | undefined {
  const read = longThreads.get(reader.session)?.get(buildMessageId(reader, rootExternalId));
  if (read === undefined) return undefined;
  const lastReadId = buildMessageId(reader, read.readToTs);
  const isStored = sqlGet(reader.store.db, `SELECT 1 FROM items WHERE id = ?`, lastReadId);
  return isStored === undefined ? undefined : read;
}

function countStoredReplies(reader: SlackChannelReader, rootId: string) {
  const stored = sqlGet<{ readonly total: number; readonly latest_ms: number | null }>(
    reader.store.db,
    `SELECT count(*) AS total,
            MAX(CASE WHEN ${CAME_WITH_THREAD_SQL} THEN i.created_at END) AS latest_ms
     FROM items i LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.parent_item_id = ? AND i.id NOT LIKE 'msg-local-%'`,
    rootId,
  );
  return { total: stored?.total ?? 0, latestMs: stored?.latest_ms ?? 0 };
}

function hasDeletedReplies(
  reader: SlackChannelReader,
  target: ChatMessageTarget,
  page: FetchedSlackThreadPage,
): boolean {
  const missing = findMissingChatMessages(reader.store, target, {
    parentExternalId: page.parentExternalId,
    fromMs: page.checkedFromMs,
    beforeMs: page.completeToMs,
    externalIds: new Set(page.messages.map((message) => message.externalId)),
  });
  return missing.length > 0;
}

function noteThreadRead(
  reader: SlackChannelReader,
  target: ChatMessageTarget,
  page: FetchedSlackThreadPage,
): void {
  const rootId = buildMessageId(reader, page.parentExternalId);
  const reads = longThreads.get(reader.session) ?? new Map<string, LongThreadRead>();
  longThreads.set(reader.session, reads);
  if (page.isEnd && page.completeFromMs === 0) {
    reads.delete(rootId);
    return;
  }
  const existing = reads.get(rootId);
  if (
    page.isOlderLookup === true &&
    existing !== undefined &&
    !page.isEnd &&
    (existing.isComplete || Number(page.readToTs) <= Number(existing.readToTs))
  ) {
    return;
  }
  const repliesAtStart = hasDeletedReplies(reader, target, page) ? undefined : page.repliesAtStart;
  reads.set(rootId, { readToTs: page.readToTs, isComplete: page.isEnd, repliesAtStart });
}

/**
 * Notes how far long threads were read, once what was read is stored. A thread that still has
 * deleted replies here, because they are too new to remove, is read from its start again.
 */
export function noteStoredThreads(
  reader: SlackChannelReader,
  target: ChatMessageTarget,
  pages: ReadonlyArray<FetchedSlackThreadPage>,
): void {
  for (const page of pages) {
    noteThreadRead(reader, target, page);
    if (!page.isEnd || page.settledReplies === undefined) continue;
    const rootId = buildMessageId(reader, page.parentExternalId);
    const { total } = countStoredReplies(reader, rootId);
    const replies = `${total} of ${page.settledReplies}`;
    settledThreads.set(rootId, { replies, readAtMs: Date.now() });
  }
}

/** A moment in the future was noted before the clock was corrected, so it does not count. */
function isWithinLast(atMs: number, durationMs: number): boolean {
  const agoMs = Date.now() - atMs;
  return agoMs >= 0 && agoMs < durationMs;
}

function wasRefusedLately(rootId: string): boolean {
  return isWithinLast(refusedAtMs.get(rootId) ?? 0, REFUSED_THREAD_REST_MS);
}

/** Slack does not say when a reply gets its text later, so such a thread is read again now and then. */
function isSettled(rootId: string, replies: string): boolean {
  const settled = settledThreads.get(rootId);
  return settled?.replies === replies && isWithinLast(settled.readAtMs, SETTLED_THREAD_REST_MS);
}

function describeReplies(root: ParsedChatMessage): string {
  return `${root.replyCount}:${root.latestReplyMs}`;
}

/** Slack can count a reply before it hands it out. */
function wasJustAnswered(root: ParsedChatMessage): boolean {
  return Date.now() - (root.latestReplyMs ?? 0) < LATE_REPLY_MARGIN_MS;
}

/**
 * Slack does not say when somebody reacts to a reply, so a thread the person wrote in lately is
 * read again now and then, unless it is too long to read in one go.
 */
function mayHaveNewReactions(
  reader: SlackChannelReader,
  root: ParsedChatMessage,
  rootId: string,
): boolean {
  if (wasJustAnswered(root)) return false;
  const reply = sqlGet(
    reader.store.db,
    `SELECT 1 FROM items WHERE parent_item_id = ? AND (flags_mask & ${String(SELF_FLAG)}) != 0
       AND created_at > ? LIMIT 1`,
    rootId,
    Date.now() - REACTIONS_EXPECTED_MS,
  );
  return reply !== undefined;
}

function findStaleThread(
  reader: SlackChannelReader,
  root: ParsedChatMessage,
): StaleThread | undefined {
  if (root.parentExternalId !== undefined || root.replyCount === 0) return undefined;
  const rootId = buildMessageId(reader, root.externalId);
  if (wasRefusedLately(rootId)) return undefined;
  const stored = countStoredReplies(reader, rootId);
  const longRead = findLongThreadRead(reader, root.externalId);
  const fromStart: StaleThread = { root, longRead, continues: false };
  if (longRead?.isComplete === false) return { root, longRead, continues: true };
  if (stored.total > root.replyCount) {
    return longRead?.repliesAtStart === describeReplies(root) ? undefined : fromStart;
  }
  const { latestReplyMs } = root;
  const hasNewest = latestReplyMs !== undefined && stored.latestMs >= latestReplyMs;
  const hasNothingToShow = isSettled(rootId, `${stored.total} of ${describeReplies(root)}`);
  const isDone =
    hasNewest && (longRead !== undefined || !mayHaveNewReactions(reader, root, rootId));
  return hasNothingToShow || isDone
    ? undefined
    : { root, longRead, continues: longRead !== undefined };
}

/**
 * Fetches the threads that changed. One with more replies than a single download fetches is
 * continued by the next download, and after that only asked for its new replies.
 */
export async function fetchStaleThreads(
  reader: SlackChannelReader,
  messages: ReadonlyArray<ParsedChatMessage>,
): Promise<StaleThreadPages> {
  const { session, channel, deps } = reader;
  const stale = messages
    .map((root) => findStaleThread(reader, root))
    .filter((thread) => thread !== undefined)
    .sort((a, b) => (b.root.latestReplyMs ?? 0) - (a.root.latestReplyMs ?? 0));
  const pages: Array<FetchedSlackThreadPage> = [];
  const containerId = buildChatContainerId(session.accountId, channel.externalId);
  let wasStopped = false;
  for (const { root, longRead, continues } of stale.slice(0, MAX_THREADS_PER_DOWNLOAD)) {
    if (!isChatContainerActive(reader.store, session.accountId, containerId)) {
      wasStopped = true;
      break;
    }
    const request = {
      session,
      channelId: channel.externalId,
      threadTs: root.externalId,
      afterTs: continues ? longRead?.readToTs : undefined,
      workspaceTeamId: channel.workspaceTeamId,
    };
    try {
      const page = await fetchSlackThreadReplies(request, deps);
      const repliesAtStart = continues ? longRead?.repliesAtStart : describeReplies(root);
      const replies = page.messages.filter((message) => message.externalId !== root.externalId);
      pages.push({
        ...page,
        messages: replies,
        parentExternalId: root.externalId,
        repliesAtStart,
        settledReplies: wasJustAnswered(root) ? undefined : describeReplies(root),
      });
    } catch (err) {
      if (classifyChatProblem(err) !== "refused") throw err;
      refusedAtMs.set(buildMessageId(reader, root.externalId), Date.now());
    }
  }
  const isCaughtUp =
    !wasStopped && stale.length <= MAX_THREADS_PER_DOWNLOAD && pages.every((page) => page.isEnd);
  return { pages, isCaughtUp };
}

/** Finds where to go on in a long thread, so that its newest replies are read again. */
function findNewestPartStart(
  reader: SlackChannelReader,
  rootExternalId: string,
  longRead: LongThreadRead | undefined,
): string | undefined {
  if (longRead === undefined || !longRead.isComplete) return longRead?.readToTs;
  return sqlGet<{ readonly external_id: string }>(
    reader.store.db,
    `SELECT external_id FROM items WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%'
     ORDER BY created_at DESC, external_id DESC LIMIT 1 OFFSET ?`,
    buildMessageId(reader, rootExternalId),
    NEWEST_REPLIES_READ_AGAIN,
  )?.external_id;
}

/**
 * Fetches a thread from its start, and its newest replies when it is a long one. When the replies
 * of `reachesMs` would be left out in between, it goes on from there instead.
 */
export async function fetchWholeThread(
  reader: SlackChannelReader,
  rootExternalId: string,
  reachesMs = Infinity,
): Promise<ReadonlyArray<FetchedSlackThreadPage>> {
  const { session, channel, deps } = reader;
  const longRead = findLongThreadRead(reader, rootExternalId);
  const request = {
    session,
    channelId: channel.externalId,
    threadTs: rootExternalId,
    workspaceTeamId: channel.workspaceTeamId,
  };
  let page = await fetchSlackThreadReplies(request, deps);
  const pages = [page];
  let isOlderLookup = false;
  if (!page.isEnd) {
    const newestStart = findNewestPartStart(reader, rootExternalId, longRead);
    const isFurther = Number(newestStart) > Number(page.readToTs);
    const nextStart = isFurther ? newestStart : page.readToTs;
    const isLeftOut = reachesMs >= page.completeToMs && reachesMs <= Number(nextStart) * 1000;
    isOlderLookup = isLeftOut;
    const afterTs = isLeftOut ? toSlackTs(reachesMs - 1) : nextStart;
    page = await fetchSlackThreadReplies({ ...request, afterTs }, deps);
    pages.push(page);
  }
  return pages.map((part) => ({
    ...part,
    parentExternalId: rootExternalId,
    repliesAtStart: longRead?.repliesAtStart,
    isOlderLookup,
  }));
}
