// @effect-diagnostics globalDate:off
import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ParsedChatMessage } from "../chat/messages/chatMessage.ts";
import { findStoredSenderPictureUrl } from "../chat/messages/chatStoredMessage.ts";
import { slackTsToMs } from "../chat/slackTime.ts";
import {
  buildChatContainerId,
  isChatContainerActive,
} from "../chat/store/list/chatContainerStore.ts";
import {
  type ChatMessageTarget,
  findMissingChatMessages,
  findStoredSenderName,
} from "../chat/store/messages/chatMessageStore.ts";
import type { ChatDriver, ChatMessagePage, ChatPosition } from "../chat/sync/chatDriver.ts";
import { fetchSlackFile } from "./files/slackFiles.ts";
import { fetchSlackOwnEmoji } from "./messages/slackEmoji.ts";
import { createSlackMessageChanger } from "./messages/slackMessageChanges.ts";
import { markSlackRead, markSlackThreadRead } from "./messages/slackReadMarks.ts";
import {
  fetchStaleThreads,
  fetchWholeThread,
  noteStoredThreads,
  type SlackChannelReader,
} from "./messages/slackThreads.ts";
import { isToldDeleted, listToldReplies } from "./messages/slackToldDeletions.ts";
import { createSlackPeopleReader } from "./people/slackPeople.ts";
import {
  clearSlackDirectory,
  fetchSlackHistory,
  openSlackConversation,
  type SlackApiDeps,
  type SlackMessagePage,
  type SlackWorkspaceSession,
  toSlackTs,
} from "./slackApi.ts";
import { listSlackConversations } from "./slackConversationList.ts";
import { planChannelRead } from "./slackDeepReads.ts";

/** A newer message can be missing because it was just sent, unless Slack said it was deleted. */
const JUST_SENT_MARGIN_MS = 10_000;

interface FetchedSlackPage extends Pick<SlackMessagePage, "messages" | "checkedFromMs"> {
  readonly parentExternalId?: string | undefined;
  readonly completeToMs?: number | undefined;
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
  const missingIds = pages.flatMap((page) =>
    findMissingChatMessages(store, target, {
      parentExternalId: page.parentExternalId,
      fromMs: page.checkedFromMs,
      beforeMs: page.completeToMs ?? Infinity,
      externalIds: new Set(page.messages.map((message) => message.externalId)),
    }).filter(
      (externalId) =>
        slackTsToMs(externalId) < checkedUntilMs ||
        isToldDeleted(target.containerExternalId, externalId),
    ),
  );
  return [...missingIds, ...listToldReplies(target.containerExternalId)];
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
    { ...history, messages: keptMessages, completeToMs: before?.ms },
    ...threads.pages,
    ...withoutReplies,
  ];
  const deletionPages: ReadonlyArray<FetchedSlackPage> =
    keptMessages.length === messages.length
      ? pages
      : [
          { ...history, messages, completeToMs: before?.ms },
          ...threads.pages,
          ...toEmptyThreadPages(messages),
        ];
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
  const lastPage = pages.at(-1);
  const isWithoutGap = pages.every(
    ({ checkedFromMs }, index) =>
      index === 0 || checkedFromMs <= (pages[index - 1]?.completeToMs ?? 0) + 1,
  );
  const firstCompletePage = isWithoutGap ? pages[0] : lastPage;
  return {
    messages: pages.flatMap((page) => page.messages),
    completeFromMs:
      lastPage?.isEnd === true ? (firstCompletePage?.checkedFromMs ?? Infinity) : Infinity,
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
    listConversations: () => listSlackConversations(store, session, deps),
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
