// @effect-diagnostics globalDate:off
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { buildChatContainerId, readStoredChatName } from "../chatContainerStore.ts";
import type {
  ChatConversationRef,
  ChatDriver,
  ChatListing,
  ChatMessagePage,
  ChatPosition,
  ListedChatConversation,
} from "../chatDriver.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import {
  buildChatMessageId,
  type ChatMessageTarget,
  findMissingChatMessages,
  findStoredSenderName,
  NOT_DOWNLOADED_REV,
} from "../chatMessageStore.ts";
import { classifyChatProblem } from "../chatProblem.ts";
import { fetchSlackActivity, type SlackConversationActivity } from "./slackActivity.ts";
import {
  fetchSlackConversations,
  fetchSlackHistory,
  fetchSlackThreadReplies,
  type ParsedSlackConversation,
  type SlackApiDeps,
  type SlackMessagePage,
  type SlackWorkspaceSession,
} from "./slackApi.ts";
import type { SlackConversationList } from "./slackConversations.ts";
import {
  describeUnnamedSlackDm,
  nameSlackDirectMessages,
  type SlackDirectMessageNames,
} from "./slackDirectMessageNames.ts";
import { slackEmojiToShortcode } from "./slackEmoji.ts";
import { isEnterpriseOrgSession, slackPostForWorkspace } from "./slackHttp.ts";
import { fillMissingSlackNames } from "./slackMissingNames.ts";
import { setSlackReaction } from "./slackReactions.ts";

const DIRECTORY_TTL_MS = 10 * 60_000;
const MAX_THREADS_PER_DOWNLOAD = 5;
const JUST_SENT_MARGIN_MS = 10_000;

interface SlackDirectory extends SlackConversationList {
  readonly names: SlackDirectMessageNames;
  readonly knownIds: ReadonlySet<string>;
  readonly readAtMs: number;
}

interface FetchedSlackPage extends SlackMessagePage {
  readonly parentExternalId?: string | undefined;
}

type SlackActivityMap = ReadonlyMap<string, SlackConversationActivity>;

const directories = new WeakMap<SlackWorkspaceSession, SlackDirectory>();

async function readDirectory(
  session: SlackWorkspaceSession,
  activity: SlackActivityMap | undefined,
  deps?: SlackApiDeps,
): Promise<SlackDirectory> {
  const cached = directories.get(session);
  const activeIds = [...(activity?.keys() ?? [])];
  if (cached !== undefined && Date.now() - cached.readAtMs < DIRECTORY_TTL_MS) {
    if (activeIds.every((id) => cached.knownIds.has(id))) return cached;
  }
  const list = await fetchSlackConversations(session, deps);
  const latestMsOf = (conv: ParsedSlackConversation) =>
    activity?.get(conv.externalId)?.latestMs ?? 0;
  const directory: SlackDirectory = {
    ...list,
    conversations: list.conversations.toSorted((a, b) => latestMsOf(b) - latestMsOf(a)),
    names: new Map(),
    knownIds: new Set([...activeIds, ...list.conversations.map((conv) => conv.externalId)]),
    readAtMs: Date.now(),
  };
  directories.set(session, directory);
  return directory;
}

function listConversation(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  activity: SlackActivityMap | undefined,
): ListedChatConversation {
  const identityValue = conv.dmUserId ?? conv.externalId;
  const known = activity?.get(conv.externalId);
  const mayBeLeftOut = activity === undefined || isEnterpriseOrgSession(session);
  return {
    container: {
      accountId: session.accountId,
      source: "slack",
      kind: conv.kind,
      externalId: conv.externalId,
      workspaceName: session.teamName,
      name: conv.name,
      topic: conv.topic,
      memberCount: conv.memberCount,
      identity: { subjectId: identityValue, kind: "slack_user", value: identityValue },
    },
    workspaceTeamId: conv.workspaceTeamId,
    activityKey: known?.latestTs ?? (mayBeLeftOut ? undefined : "0"),
    latestMs: known?.latestMs ?? 0,
    readUpToMs: known?.readUpToMs,
  };
}

async function listConversations(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ChatListing> {
  const activity = await fetchSlackActivity(session, deps);
  const directory = await readDirectory(session, activity, deps);
  const { conversations, names, warnings, isCut } = directory;
  const directMessages = conversations.filter((conv) => conv.kind === "dm");
  await nameSlackDirectMessages(session, directMessages, names, deps);
  await fillMissingSlackNames(store, session, deps);
  const nameOf = (conv: ParsedSlackConversation) =>
    names.get(conv.externalId) ??
    readStoredChatName(store, buildChatContainerId(session.accountId, conv.externalId)) ??
    describeUnnamedSlackDm(session, conv);
  return {
    conversations: conversations.map((conv) => ({
      ...listConversation(session, conv, activity),
      nameFrom: conv.kind === "dm" ? () => nameOf(conv) : undefined,
    })),
    isComplete: !isCut && warnings.length === 0 && conversations.length > 0,
    warnings,
  };
}

function toSlackTs(ms: number): string {
  return (ms / 1000).toFixed(6);
}

function isThreadStale(
  store: StoreDb,
  target: Pick<ChatMessageTarget, "source" | "accountId" | "containerExternalId">,
  root: ParsedChatMessage,
): boolean {
  if (root.parentExternalId !== undefined || root.replyCount === 0) return false;
  const stored = sqlGet<{ readonly total: number; readonly latest_ms: number | null }>(
    store.db,
    `SELECT count(*) AS total,
            MAX(CASE WHEN b.provider_rev != ? THEN i.created_at END) AS latest_ms
     FROM items i LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.parent_item_id = ? AND i.id NOT LIKE 'msg-local-%'`,
    NOT_DOWNLOADED_REV,
    buildChatMessageId(target, root.externalId),
  );
  if (stored === undefined || stored.total === 0) return true;
  if (stored.total > root.replyCount) return true;
  return root.latestReplyMs === undefined || (stored.latest_ms ?? 0) < root.latestReplyMs;
}

async function fetchStaleThreads(args: {
  readonly store: StoreDb;
  readonly session: SlackWorkspaceSession;
  readonly channel: ChatConversationRef;
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<ReadonlyArray<FetchedSlackPage>> {
  const { store, session, channel, deps } = args;
  const target = {
    source: "slack",
    accountId: session.accountId,
    containerExternalId: channel.externalId,
  } as const;
  const stale = args.messages
    .filter((root) => isThreadStale(store, target, root))
    .sort((a, b) => (b.latestReplyMs ?? 0) - (a.latestReplyMs ?? 0))
    .slice(0, MAX_THREADS_PER_DOWNLOAD);
  const pages: Array<FetchedSlackPage> = [];
  for (const root of stale) {
    const request = {
      session,
      channelId: channel.externalId,
      threadTs: root.externalId,
      workspaceTeamId: channel.workspaceTeamId,
    };
    try {
      const { messages, completeFromMs } = await fetchSlackThreadReplies(request, deps);
      const replies = messages.filter((message) => message.externalId !== root.externalId);
      pages.push({ messages: replies, completeFromMs, parentExternalId: root.externalId });
    } catch (err) {
      if (classifyChatProblem(err) !== "refused") throw err;
    }
  }
  return pages;
}

/** Says these messages have no replies, so ones stored before the last was deleted are removed. */
function toEmptyThreadPages(
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<FetchedSlackPage> {
  return messages
    .filter((message) => message.parentExternalId === undefined && message.replyCount === 0)
    .map((root) => ({ messages: [], completeFromMs: 0, parentExternalId: root.externalId }));
}

function findDeletedMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  pages: ReadonlyArray<FetchedSlackPage>,
  checkedUntilMs: number,
): ReadonlyArray<string> {
  return pages.flatMap((page) =>
    findMissingChatMessages(store, target, {
      parentExternalId: page.parentExternalId,
      fromMs: page.completeFromMs,
      beforeMs: checkedUntilMs,
      externalIds: new Set(page.messages.map((message) => message.externalId)),
    }),
  );
}

async function fetchWholeThread(args: {
  readonly store: StoreDb;
  readonly session: SlackWorkspaceSession;
  readonly channel: ChatConversationRef;
  readonly rootExternalId: string;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<ChatMessagePage> {
  const { store, session, channel, rootExternalId, deps } = args;
  const checkedUntilMs = Date.now() - JUST_SENT_MARGIN_MS;
  const request = {
    session,
    channelId: channel.externalId,
    threadTs: rootExternalId,
    workspaceTeamId: channel.workspaceTeamId,
  };
  const replies = await fetchSlackThreadReplies(request, deps);
  const page: FetchedSlackPage = { ...replies, parentExternalId: rootExternalId };
  return {
    ...page,
    findDeleted: (target) => findDeletedMessages(store, target, [page], checkedUntilMs),
  };
}

async function markSlackRead(
  session: SlackWorkspaceSession,
  channel: ChatConversationRef,
  upTo: ChatPosition,
  deps?: SlackApiDeps,
): Promise<void> {
  await slackPostForWorkspace({
    method: "conversations.mark",
    session,
    params: { channel: channel.externalId, ts: upTo.externalId ?? toSlackTs(upTo.ms) },
    workspaceTeamId: channel.workspaceTeamId,
    deps,
  });
}

/** Reads one signed-in Slack workspace or Enterprise Grid organisation. */
export function createSlackDriver(
  store: StoreDb,
  session: SlackWorkspaceSession,
  apiDeps?: SlackApiDeps,
): ChatDriver {
  const deps: SlackApiDeps = {
    ...apiDeps,
    storedUserName: (userId) => findStoredSenderName(store, session.accountId, userId),
  };
  const fetchPage = async (
    channel: ChatConversationRef,
    before?: ChatPosition,
  ): Promise<ChatMessagePage> => {
    const checkedUntilMs = before?.ms ?? Date.now() - JUST_SENT_MARGIN_MS;
    const beforeTs = before === undefined ? undefined : toSlackTs(before.ms + 1);
    const history = await fetchSlackHistory(
      {
        session,
        channelId: channel.externalId,
        workspaceTeamId: channel.workspaceTeamId,
        beforeTs,
      },
      deps,
    );
    const messages = history.messages;
    const threads = await fetchStaleThreads({ store, session, channel, messages, deps });
    const withoutReplies = toEmptyThreadPages(messages);
    const pages: ReadonlyArray<FetchedSlackPage> = [history, ...threads, ...withoutReplies];
    return {
      messages: pages.flatMap((page) => page.messages),
      completeFromMs: history.completeFromMs,
      findDeleted: (target) => findDeletedMessages(store, target, pages, checkedUntilMs),
    };
  };
  return {
    source: "slack",
    accountId: session.accountId,
    isSelf: (senderSubjectId) => senderSubjectId === session.userId,
    listConversations: () => listConversations(store, session, deps),
    fetchMessages: (channel) => fetchPage(channel),
    fetchOlderMessages: fetchPage,
    fetchThread: (channel, rootExternalId) =>
      fetchWholeThread({ store, session, channel, rootExternalId, deps }),
    markRead: (channel, upTo) => markSlackRead(session, channel, upTo, deps),
    reactionKeyOf: slackEmojiToShortcode,
    setReaction: (channel, ts, reaction) =>
      setSlackReaction(session, { channel, ts }, reaction, deps),
  };
}
