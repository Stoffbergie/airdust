// @effect-diagnostics globalDate:off
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  buildChatContainerId,
  isChatContainerActive,
  readStoredChatName,
} from "../chatContainerStore.ts";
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
  type ChatMessageTarget,
  findMissingChatMessages,
  findStoredSenderName,
} from "../chatMessageStore.ts";
import { fetchSlackActivity, type SlackConversationActivity } from "./slackActivity.ts";
import {
  fetchSlackConversations,
  fetchSlackHistory,
  type ParsedSlackConversation,
  type SlackApiDeps,
  type SlackConversationList,
  type SlackMessagePage,
  type SlackWorkspaceSession,
} from "./slackApi.ts";
import { planChannelRead } from "./slackDeepReads.ts";
import {
  describeUnnamedSlackDm,
  nameSlackDirectMessages,
  type SlackDirectMessageNames,
} from "./slackDirectMessageNames.ts";
import { fetchSlackOwnEmoji, slackEmojiToShortcode } from "./slackEmoji.ts";
import { fetchSlackFile } from "./slackFiles.ts";
import { isEnterpriseOrgSession, slackPostForWorkspace } from "./slackHttp.ts";
import { toSlackTs } from "./slackMessage.ts";
import { fillMissingSlackNames } from "./slackMissingNames.ts";
import { createSlackPeopleReader } from "./slackPeople.ts";
import { setSlackReaction } from "./slackReactions.ts";
import {
  fetchStaleThreads,
  fetchWholeThread,
  noteStoredThreads,
  type SlackChannelReader,
} from "./slackThreads.ts";

const DIRECTORY_TTL_MS = 10 * 60_000;
const JUST_SENT_MARGIN_MS = 10_000;

interface SlackDirectory extends SlackConversationList {
  readonly names: SlackDirectMessageNames;
  readonly knownIds: ReadonlySet<string>;
  readonly readAtMs: number;
}

interface FetchedSlackPage extends Pick<SlackMessagePage, "messages" | "checkedFromMs"> {
  readonly parentExternalId?: string | undefined;
  readonly completeToMs?: number | undefined;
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

/** Reads what the workspace is called in Airdust, which can differ from its name in Slack. */
function readWorkspaceName(store: StoreDb, session: SlackWorkspaceSession): string {
  const account = sqlGet<{ readonly label: string }>(
    store.db,
    `SELECT label FROM accounts WHERE id = ?`,
    session.accountId,
  );
  return account?.label || session.teamName;
}

function listConversation(
  session: SlackWorkspaceSession,
  conv: ParsedSlackConversation,
  {
    names,
    activity,
    workspaceName,
  }: Pick<SlackDirectory, "names"> & {
    readonly activity?: SlackActivityMap | undefined;
    readonly workspaceName: string;
  },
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
      workspaceName,
      name: names.get(conv.externalId) ?? conv.name,
      topic: conv.topic,
      memberCount: conv.memberCount,
      identity: { subjectId: identityValue, kind: "slack_user", value: identityValue },
    },
    workspaceTeamId: conv.workspaceTeamId,
    activityKey: known?.latestTs ?? (mayBeLeftOut ? undefined : "0"),
    latestMs: known?.latestMs ?? 0,
    readUpToMs: known?.readUpToMs,
    readMarkMs: known?.readMarkMs,
    mayHaveUnreadMention: known?.mayHaveUnreadMention,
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
  const hasNewNames = await fillMissingSlackNames(store, session, deps);
  const nameOf = (conv: ParsedSlackConversation) =>
    names.get(conv.externalId) ??
    readStoredChatName(store, buildChatContainerId(session.accountId, conv.externalId)) ??
    describeUnnamedSlackDm(session, conv);
  const workspaceName = readWorkspaceName(store, session);
  return {
    conversations: conversations.map((conv) => ({
      ...listConversation(session, conv, { names, activity, workspaceName }),
      nameFrom: conv.kind === "dm" ? () => nameOf(conv) : undefined,
    })),
    isComplete: !isCut && warnings.length === 0 && conversations.length > 0,
    hasNewNames,
    findNames: () => nameSlackDirectMessages(session, directMessages, names, deps),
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
    ...createSlackPeopleReader(session, deps),
    fetchFile: (url, request) => fetchSlackFile(session, url, request, deps),
    fetchOwnEmoji: () => fetchSlackOwnEmoji(session, deps),
    addEmojiUrl: session.domain && `https://${session.domain}.slack.com/customize/emoji`,
    markRead: (channel, upTo) => markSlackRead(session, channel, upTo, deps),
    reactionKeyOf: slackEmojiToShortcode,
    setReaction: (channel, ts, reaction) =>
      setSlackReaction(session, { channel, ts }, reaction, deps),
  };
}
