import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  type ChatOfInboxRow,
  markChatInboxRead,
  projectChatConversationToInbox,
  readConnectedAtMs,
  refreshChatInboxRow,
} from "../../inbox/chatInboxProjection.ts";
import { settleArrivedChatMessages } from "../../outbox/chat/chatOutboxReconcile.ts";
import {
  chatReadUpToMs,
  extendCompleteRange,
  isChatInboxKeptUnread,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "../list/chatContainerMeta.ts";
import { storeListedMeta } from "../list/chatListedMeta.ts";
import { removeUnwantedInboxMessage } from "../messages/chatDeletedInboxRow.ts";
import { removeDeletedMessages } from "../messages/chatDeletedMessages.ts";
import { readArrivedMessages } from "../messages/chatEveryoneMention.ts";
import {
  chatMessagePreview,
  isOnlyInThread,
  comesWithPosts,
  type ParsedChatMessage,
} from "../messages/chatMessage.ts";
import { readQuotedParents } from "../messages/chatQuotedParents.ts";
import {
  bringReactionIn,
  findNewReaction,
  type NewReaction,
} from "../reactions/chatReactionNews.ts";
import {
  listArrivingReplies,
  listReadMessages,
  markArrivedRepliesRead,
  markOldRepliesRead,
  markProviderReadReplies,
} from "../reading/chatReadMarks.ts";
import {
  buildChatContainerId,
  renameChatContainer,
  showListedChatContainer,
  type SyncedChatContainer,
  upsertChatContainer,
} from "../store/list/chatContainerStore.ts";
import { hasQuotedThreads } from "../store/list/shownInChannel.ts";
import {
  buildChatMessageId,
  type ChatMessageTarget,
  countChatMessagesSince,
  listOtherSenderNames,
  refreshReplyCounts,
  storeChatMessages,
} from "../store/messages/chatMessageStore.ts";
import { threadQuotedReplies } from "../store/messages/quotedThreads.ts";
import type { ChatDriver, ChatMessagePage, ListedChatConversation } from "./chatDriver.ts";

export function buildTarget(driver: ChatDriver, container: SyncedChatContainer): ChatMessageTarget {
  return {
    source: container.source,
    accountId: container.accountId,
    containerId: buildChatContainerId(container.accountId, container.externalId),
    containerExternalId: container.externalId,
    containerName: container.name,
    isSelf: driver.isSelf,
  };
}

/** Names a listed conversation, for some after the people who wrote in it. */
export function nameFromStoredMessages(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
): SyncedChatContainer {
  const { container, nameFrom } = listed;
  if (nameFrom === undefined) return container;
  const containerId = buildChatContainerId(container.accountId, container.externalId);
  const isLeftOut = (senderSubjectId: string) =>
    driver.isSelf(senderSubjectId) || listed.needsNameOf?.(senderSubjectId) === false;
  const readOtherSenderNames = () => listOtherSenderNames(store, containerId, isLeftOut);
  return { ...container, name: nameFrom(readOtherSenderNames) };
}

/** Updates the unread count and inbox row to match how far the person has read. */
export function refreshChatUnread(
  store: StoreDb,
  containerId: string,
  hasUndownloadedMessages: boolean,
): boolean {
  const meta = readChatContainerMeta(store, containerId);
  const readUpToMs = chatReadUpToMs(meta);
  if (readUpToMs === undefined) return false;
  const isBehind = hasUndownloadedMessages && (meta.latestMs ?? 0) > readUpToMs;
  const stored = countChatMessagesSince(store, containerId, readUpToMs);
  const unread = isBehind ? Math.max(1, stored) : stored;
  const undownloadedMs = isBehind ? meta.latestMs : undefined;
  const isUndownloadedNews = undownloadedMs !== meta.undownloadedMs;
  if (isUndownloadedNews) updateChatContainerMeta(store, containerId, { undownloadedMs });
  const result = store.db
    .prepare(`UPDATE containers SET unread_count = ? WHERE id = ? AND unread_count != ?`)
    .run(unread, containerId, unread);
  const inboxChanged =
    !isChatInboxKeptUnread(meta) && markChatInboxRead(store, containerId, readUpToMs);
  return Number(result.changes) > 0 || isUndownloadedNews || inboxChanged;
}

/** Gives a stored conversation the name its people have now, and returns whether that is new. */
export function renameListedConversation(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
): boolean {
  const container = nameFromStoredMessages(store, driver, listed);
  const isRenamed = renameChatContainer(store, container);
  if (isRenamed) {
    refreshChatInboxRow(store, buildChatContainerId(container.accountId, container.externalId));
  }
  return isRenamed;
}

/** Stores what the provider's list says about one conversation, before downloading messages. */
export function storeListedConversation(
  store: StoreDb,
  driver: ChatDriver,
  listed: ListedChatConversation,
): boolean {
  const container = nameFromStoredMessages(store, driver, listed);
  const containerId = buildChatContainerId(container.accountId, container.externalId);
  const isShownAgain = showListedChatContainer(store, containerId);
  const containerChanged = upsertChatContainer(store, container) || isShownAgain;
  if (containerChanged) refreshChatInboxRow(store, containerId);
  const { known, hasNewReach } = storeListedMeta(store, containerId, listed, isShownAgain);
  const { readUpToMs = 0 } = listed;
  const hasReadFurther = readUpToMs > (known.providerReadMs ?? 0);
  const repliesChanged = hasReadFurther && markProviderReadReplies(store, containerId, readUpToMs);
  const isBehind = listed.activityKey !== undefined && known.activityKey !== listed.activityKey;
  const unreadChanged = refreshChatUnread(store, containerId, isBehind);
  const inboxChanged = removeUnwantedInboxMessage(store, containerId);
  return [containerChanged, repliesChanged, unreadChanged, inboxChanged, hasNewReach].some(Boolean);
}

interface ProjectToInboxArgs {
  readonly container: SyncedChatContainer;
  readonly target: ChatMessageTarget;
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly readUpToMs: number;
  readonly reaction?: NewReaction | undefined;
}

/** Leaves out replies that were read in their thread, or before they turned out to be a mention. */
function listInboxMessages(store: StoreDb, { target, messages }: ProjectToInboxArgs) {
  const idOf = (message: ParsedChatMessage) => buildChatMessageId(target, message.externalId);
  const replyIds = messages.filter(isOnlyInThread).map(idOf);
  const readIds = new Set(listReadMessages(store, replyIds));
  return messages.filter((message) => message.isDeleted !== true && !readIds.has(idOf(message)));
}

/** Up to where replies count as read by themselves. Where they are quotes, only those marked so. */
function readThreadsReadMs(store: StoreDb, container: SyncedChatContainer): number {
  return hasQuotedThreads(container) ? 0 : readConnectedAtMs(store, container.source);
}

function describeInboxChat({ container, target }: ProjectToInboxArgs): ChatOfInboxRow {
  return {
    source: container.source,
    accountId: container.accountId,
    accountLabel: container.workspaceName,
    containerId: target.containerId,
    containerKind: container.kind,
    containerName: container.name,
  };
}

function projectToInbox(store: StoreDb, args: ProjectToInboxArgs): boolean {
  const { container, target } = args;
  const readThreadsUpToMs = readThreadsReadMs(store, container);
  const isProjected = projectChatConversationToInbox(store, {
    ...describeInboxChat(args),
    candidates: listInboxMessages(store, args).map((message) => ({
      itemId: buildChatMessageId(target, message.externalId),
      threadId:
        message.parentExternalId !== undefined
          ? buildChatMessageId(target, message.parentExternalId)
          : target.containerId,
      senderName: message.senderName,
      senderInitials: message.senderInitials,
      senderTint: message.senderTint,
      createdAtMs: message.createdAtMs,
      bodyText: chatMessagePreview(message),
      isMention: message.isMention,
      comesWithPosts: comesWithPosts(message),
      isSelf: target.isSelf(message.senderSubjectId),
      isUnread:
        message.createdAtMs > (isOnlyInThread(message) ? readThreadsUpToMs : args.readUpToMs),
    })),
  });
  const isRemoved = removeUnwantedInboxMessage(store, target.containerId);
  const { reaction } = args;
  const isReactionIn =
    reaction !== undefined && bringReactionIn(store, describeInboxChat(args), reaction);
  return isRemoved || isProjected || isReactionIn;
}

/**
 * Stores messages that were downloaded. Reading a conversation can go past a gap, so only the mark
 * of Teams says that somebody saw a reply that comes in now.
 */
function storeMessages(store: StoreDb, target: ChatMessageTarget, page: ChatMessagePage): boolean {
  const removed = removeDeletedMessages(store, target, page);
  const stored = storeChatMessages(store, target, page.messages);
  const settled = settleArrivedChatMessages(store, { ...target, messages: page.messages });
  const moved = threadQuotedReplies(store.db, target.containerId, false);
  return [removed, stored, settled, moved].some(Boolean);
}

/** Stores the replies of one thread, and returns whether anything changed. */
export function storeChatThread(
  store: StoreDb,
  driver: ChatDriver,
  args: { readonly listed: ListedChatConversation; readonly page: ChatMessagePage },
): boolean {
  const container = nameFromStoredMessages(store, driver, args.listed);
  const target = buildTarget(driver, container);
  const page = { ...args.page, messages: readArrivedMessages(store, target, args.page.messages) };
  const { messages } = page;
  const isChanged = store.transaction(() => {
    const newReplies = listArrivingReplies(store, target, messages);
    const reaction = findNewReaction(store, target, messages);
    const messagesChanged = storeMessages(store, target, page);
    markOldRepliesRead(store, target.containerId, newReplies);
    const recounted = refreshReplyCounts(store, target, messages);
    const readUpToMs = chatReadUpToMs(readChatContainerMeta(store, target.containerId)) ?? 0;
    const projected = projectToInbox(store, {
      container,
      target,
      messages: readQuotedParents(store, target, messages),
      readUpToMs,
      reaction,
    });
    return messagesChanged || recounted || projected;
  });
  page.onStored?.(target);
  return isChanged;
}

function projectOlderUnreadMentions(store: StoreDb, args: ProjectToInboxArgs): boolean {
  const readThreadsUpToMs = readThreadsReadMs(store, args.container);
  const unreadMentions = args.messages.filter(
    (m) => m.isMention && m.createdAtMs > (isOnlyInThread(m) ? readThreadsUpToMs : args.readUpToMs),
  );
  if (unreadMentions.length === 0) return false;
  projectToInbox(store, { ...args, messages: unreadMentions });
  return refreshChatUnread(store, args.target.containerId, false);
}

/**
 * Stores one download of a conversation in a single transaction, and returns whether it changed.
 * Leaves out an older page once messages after it are missing, because it would hide that gap.
 */
export function storeChatPage(
  store: StoreDb,
  driver: ChatDriver,
  args: {
    readonly listed: ListedChatConversation;
    readonly page: ChatMessagePage;
    /** The moment an older page goes back from. */
    readonly olderThanMs?: number | undefined;
  },
): boolean {
  const { listed, olderThanMs = Infinity } = args;
  const target = buildTarget(driver, nameFromStoredMessages(store, driver, listed));
  const page = { ...args.page, messages: readArrivedMessages(store, target, args.page.messages) };
  const known = readChatContainerMeta(store, target.containerId);
  if (olderThanMs < (known.completeFromMs ?? 0)) return false;
  const isChanged = store.transaction(() => {
    const newReplies = listArrivingReplies(store, target, page.messages);
    const reaction = findNewReaction(store, target, page.messages);
    const messagesChanged = storeMessages(store, target, page);
    const container = nameFromStoredMessages(store, driver, listed);
    if (container.name !== target.containerName) {
      storeChatMessages(store, buildTarget(driver, container), page.messages);
    }
    const recounted = refreshReplyCounts(store, target, page.messages);
    const renamed = upsertChatContainer(store, container);
    const meta = readChatContainerMeta(store, target.containerId);
    updateChatContainerMeta(store, target.containerId, extendCompleteRange(meta, page));
    markOldRepliesRead(store, target.containerId, newReplies);
    markArrivedRepliesRead(store, target.containerId, meta.providerReadMs ?? 0, newReplies);
    const arrived = {
      container,
      target,
      messages: readQuotedParents(store, target, page.messages),
      readUpToMs: chatReadUpToMs(meta) ?? 0,
    };
    if (olderThanMs !== Infinity) {
      const unreadChanged = projectOlderUnreadMentions(store, arrived);
      return messagesChanged || recounted || unreadChanged || page.completeFromMs < olderThanMs;
    }
    if (listed.activityKey !== undefined) {
      updateChatContainerMeta(store, target.containerId, { activityKey: listed.activityKey });
    }
    const projected = projectToInbox(store, { ...arrived, reaction });
    const unreadChanged = refreshChatUnread(store, target.containerId, false);
    return [messagesChanged, recounted, renamed, projected, unreadChanged].some(Boolean);
  });
  page.onStored?.(target);
  return isChanged;
}
