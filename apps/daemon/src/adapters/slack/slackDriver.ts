// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  buildChatContainerId,
  isChatContainerActive,
  readStoredChatName,
} from "../chatContainerStore.ts";
import type {
  ChatDriver,
  ChatListing,
  ChatMessagePage,
  ChatPosition,
  ListedChatConversation,
} from "../chatDriver.ts";
import type { ParsedChatMessage } from "../chatMessage.ts";
import {
  type ChatMessageTarget,
  findMissingChatMessages,
  findStoredSenderName,
} from "../chatMessageStore.ts";
import { findStoredSenderPictureUrl } from "../chatStoredMessage.ts";
import { fetchSlackActivity, type SlackConversationActivity } from "./slackActivity.ts";
import {
  clearSlackDirectory,
  fetchSlackHistory,
  isEnterpriseOrgSession,
  openSlackConversation,
  type ParsedSlackConversation,
  readProtectedSlackExternalIds,
  readSlackDirectory,
  type SlackApiDeps,
  type SlackDirectory,
  type SlackMessagePage,
  type SlackWorkspaceSession,
  toSlackTs,
} from "./slackApi.ts";
import { noteUnreadReplies, planChannelRead } from "./slackDeepReads.ts";
import { describeUnnamedSlackDm, nameSlackDirectMessages } from "./slackDirectMessageNames.ts";
import { fetchSlackOwnEmoji } from "./slackEmoji.ts";
import { fetchSlackFile } from "./slackFiles.ts";
import { createSlackMessageChanger } from "./slackMessageChanges.ts";
import { fillMissingSlackNames } from "./slackMissingNames.ts";
import { createSlackPeopleReader } from "./slackPeople.ts";
import { markSlackRead, markSlackThreadRead } from "./slackReadMarks.ts";
import {
  fetchStaleThreads,
  fetchWholeThread,
  noteStoredThreads,
  type SlackChannelReader,
} from "./slackThreads.ts";

const JUST_SENT_MARGIN_MS = 10_000;

interface FetchedSlackPage extends Pick<SlackMessagePage, "messages" | "checkedFromMs"> {
  readonly parentExternalId?: string | undefined;
  readonly completeToMs?: number | undefined;
}

type SlackActivityMap = ReadonlyMap<string, SlackConversationActivity>;

/** Reads what the workspace is called in Airdust, which can differ from its name in Slack. */
function readWorkspaceName(store: StoreDb, session: SlackWorkspaceSession): string {
  const account = sqlGet<{ readonly label: string }>(
    store.db,
    `SELECT label FROM accounts WHERE id = ?`,
    session.accountId,
  );
  return account?.label || session.teamName;
}

function resolveSlackMuted(
  known: SlackConversationActivity | undefined,
  mutedSet: ReadonlySet<string> | undefined,
  externalId: string,
): boolean | undefined {
  if (known?.isMuted === true || mutedSet?.has(externalId) === true) return true;
  if (known?.isMuted === false || mutedSet !== undefined) return false;
  return undefined;
}

/** Changes with every message, also with one in a thread they follow. */
function toActivityKey({ latestTs, unreadReplies }: SlackConversationActivity): string {
  return unreadReplies > 0 ? `${latestTs}+${String(unreadReplies)}` : latestTs;
}

function listConversation(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  {
    names,
    mutedByTeam,
    activity,
    workspaceName,
  }: Pick<SlackDirectory, "names" | "mutedByTeam"> & {
    readonly activity?: SlackActivityMap | undefined;
    readonly workspaceName: string;
  },
): ListedChatConversation {
  const identityValue = conv.dmUserId ?? conv.externalId;
  const known = activity?.get(conv.externalId);
  const containerId = buildChatContainerId(session.accountId, conv.externalId);
  if (known !== undefined) noteUnreadReplies(containerId, known.unreadReplies);
  const mutedSet = mutedByTeam.get(conv.workspaceTeamId ?? session.teamId);
  const mayBeLeftOut = activity === undefined || isEnterpriseOrgSession(session);
  const quietKey = mayBeLeftOut ? undefined : "0";
  return {
    container: {
      accountId: session.accountId,
      source: "slack",
      kind: conv.kind,
      externalId: conv.externalId,
      workspaceName,
      name: names.get(conv.externalId) ?? conv.name,
      topic: conv.topic,
      memberCount: conv.memberCount,
      identity: { subjectId: identityValue, kind: "slack_user", value: identityValue },
    },
    workspaceTeamId: conv.workspaceTeamId,
    activityKey: known === undefined ? quietKey : toActivityKey(known),
    latestMs: known?.latestMs ?? 0,
    readUpToMs: known?.readUpToMs,
    readMarkMs: known?.readMarkMs,
    mayHaveUnreadMention: known?.mayHaveUnreadMention,
    isMuted: resolveSlackMuted(known, mutedSet, conv.externalId),
  };
}

/** Also changes with a new list of channels, and as long as names are still being looked up. */
function toNewsKey(
  { fetchedAtMs, names }: SlackDirectory,
  activity: SlackActivityMap | undefined,
): string | undefined {
  return activity && JSON.stringify([fetchedAtMs, names.size, ...activity]);
}

async function listConversations(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ChatListing> {
  const activity = await fetchSlackActivity(session, deps);
  const directory = await readSlackDirectory(session, activity, deps);
  const { conversations, names, mutedByTeam } = directory;
  const nameOf = (conv: ParsedSlackConversation) =>
    names.get(conv.externalId) ??
    readStoredChatName(store, buildChatContainerId(session.accountId, conv.externalId)) ??
    describeUnnamedSlackDm(session, conv);
  const workspaceName = readWorkspaceName(store, session);
  const isCut = directory.isCut || directory.warnings.length > 0 || conversations.length === 0;
  return {
    conversations: conversations.map((conv) => ({
      ...listConversation(session, conv, { names, mutedByTeam, activity, workspaceName }),
      nameFrom: conv.kind === "dm" ? () => nameOf(conv) : undefined,
    })),
    isComplete: !isCut,
    isCut,
    protectedExternalIds: readProtectedSlackExternalIds(
      session,
      conversations,
      directory.fetchedAtMs,
    ),
    correctMessages: () => fillMissingSlackNames(store, session, deps),
    newsKey: isCut ? undefined : toNewsKey(directory, activity),
    findNames: () =>
      nameSlackDirectMessages(
        session,
        conversations.filter((conv) => conv.kind === "dm"),
        names,
        deps,
      ),
  };
}

/** Says these messages have no replies, so ones stored before the last was deleted are removed. */
function toEmptyThreadPages(
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<FetchedSlackPage> {
  return messages
    .filter((message) => message.parentExternalId === undefined && message.replyCount === 0)
    .map((root) => ({ messages: [], checkedFromMs: 0, parentExternalId: root.externalId }));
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
      fromMs: page.checkedFromMs,
      beforeMs: Math.min(checkedUntilMs, page.completeToMs ?? checkedUntilMs),
      externalIds: new Set(page.messages.map((message) => message.externalId)),
    }),
  );
}

async function fetchPage(
  reader: SlackChannelReader,
  before?: ChatPosition,
): Promise<ChatMessagePage> {
  const { store, session, channel, deps } = reader;
  const checkedUntilMs = before?.ms ?? Date.now() - JUST_SENT_MARGIN_MS;
  const containerId = buildChatContainerId(session.accountId, channel.externalId);
  const plan = planChannelRead(store, containerId, before !== undefined);
  const history = await fetchSlackHistory(
    {
      session,
      channelId: channel.externalId,
      workspaceTeamId: channel.workspaceTeamId,
      beforeTs: before === undefined ? undefined : toSlackTs(before.ms + 1),
      pageSize: plan.pageSize,
    },
    deps,
  );
  const messages = history.messages.map((message) =>
    message.parentExternalId === undefined ? message : { ...message, cameWithChannel: true },
  );
  const roots = messages.filter(plan.mayHaveNewReplies);
  const threads = isChatContainerActive(store, session.accountId, containerId)
    ? await fetchStaleThreads(reader, roots)
    : { pages: [], isCaughtUp: true };
  const keptMessages =
    plan.keepChats || before !== undefined ? messages : messages.filter(plan.shouldKeepRoot);
  const withoutReplies = toEmptyThreadPages(keptMessages);
  const pages: ReadonlyArray<FetchedSlackPage> = [
    { ...history, messages: keptMessages },
    ...threads.pages,
    ...withoutReplies,
  ];
  const deletionPages: ReadonlyArray<FetchedSlackPage> =
    keptMessages.length === messages.length
      ? pages
      : [{ ...history, messages }, ...threads.pages, ...toEmptyThreadPages(messages)];
  const keptCompleteFromMs =
    plan.keepChats || before !== undefined || keptMessages.length === messages.length
      ? history.completeFromMs
      : Math.min(...keptMessages.slice(0, 50).map((message) => message.createdAtMs));
  return {
    messages: pages.flatMap((page) => page.messages),
    completeFromMs: keptCompleteFromMs,
    checkedTimes: [{ fromMs: history.checkedFromMs, beforeMs: Infinity }],
    hasMoreThreads: !threads.isCaughtUp,
    hasCallNews: history.hasCallNews,
    findDeleted: (target) => findDeletedMessages(store, target, deletionPages, checkedUntilMs),
    onStored: (target) => {
      noteStoredThreads(reader, target, threads.pages);
      plan.noteThreadsRead(threads.isCaughtUp);
    },
  };
}

async function fetchThread(
  reader: SlackChannelReader,
  rootExternalId: string,
  reachesMs?: number,
): Promise<ChatMessagePage> {
  const checkedUntilMs = Date.now() - JUST_SENT_MARGIN_MS;
  const pages = await fetchWholeThread(reader, rootExternalId, reachesMs);
  return {
    messages: pages.flatMap((page) => page.messages),
    completeFromMs: pages.some((page) => page.isEnd) ? 0 : Infinity,
    checkedTimes: pages.map((page) => ({
      fromMs: page.checkedFromMs,
      beforeMs: page.completeToMs,
    })),
    findDeleted: (target) => findDeletedMessages(reader.store, target, pages, checkedUntilMs),
    onStored: (target) => noteStoredThreads(reader, target, pages),
  };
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
    storedPictureUrl: (senderId) => findStoredSenderPictureUrl(store, session.accountId, senderId),
  };
  return {
    source: "slack",
    accountId: session.accountId,
    selfId: session.userId,
    isSelf: (senderSubjectId) => senderSubjectId.toLowerCase() === session.userId.toLowerCase(),
    listConversations: () => listConversations(store, session, deps),
    fetchMessages: (channel) => fetchPage({ store, session, channel, deps }),
    fetchOlderMessages: (channel, before) => fetchPage({ store, session, channel, deps }, before),
    fetchThread: (channel, rootExternalId, reachesMs) =>
      fetchThread({ store, session, channel, deps }, rootExternalId, reachesMs),
    ...createSlackPeopleReader(store, session, deps),
    fetchFile: (url, request) => fetchSlackFile(session, url, request, deps),
    fetchOwnEmoji: () => fetchSlackOwnEmoji(session, deps),
    addEmojiUrl: session.domain && `https://${session.domain}.slack.com/customize/emoji`,
    openConversation: (personIds, workspaceTeamId, beforeAttempt) => {
      clearSlackDirectory(session);
      const extraTeamIds = sqlAll<{ readonly team_id: string }>(
        store.db,
        `SELECT DISTINCT json_extract(meta_json, '$.workspaceTeamId') AS team_id
         FROM containers WHERE account_id = ? AND json_extract(meta_json, '$.workspaceTeamId') IS NOT NULL`,
        session.accountId,
      ).map((row) => row.team_id);
      return openSlackConversation(session, personIds, deps, {
        workspaceTeamId,
        extraTeamIds,
        beforeAttempt,
      }).finally(() => clearSlackDirectory(session));
    },
    markRead: (channel, upTo) => markSlackRead(session, channel, upTo, deps),
    markThreadRead: (channel, rootTs, upTo) =>
      markSlackThreadRead(session, { channel, rootTs }, upTo, deps),
    ...createSlackMessageChanger(session, deps),
  };
}
