import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChannelDetailsView, QuotedMessageView } from "@airdust/contracts";

import type {
  ChatEntry,
  DirectMessageThread,
  FocusedChatMessage,
  NavSection,
} from "../../../workspace/workspaceTypes.ts";
import type { useInboxFeed } from "../../inbox/list/useInboxFeed.ts";
import { opensChat } from "../../writing/drafts/chatDrafts.ts";
import { subscribe } from "../../writing/drafts/draftStorage.ts";
import { isStarted, readReply } from "../../writing/drafts/savedDrafts.ts";
import { hasTextsInPlace } from "../../writing/editor/sendReply.ts";
import { chatDraftKey } from "../messages/chatDelivery.ts";
import { moveEdits } from "../messages/messageEdits.ts";
import { useQuotedMessage } from "./quotedMessage.ts";
import { type ChatLoading, type ChatVisit, useChatLoader } from "./useChatLoader.ts";
import { useItemInView } from "./useItemInView.ts";
import { markOpenedRead } from "./useReadState.ts";

interface OpenChatPlace {
  readonly section: NavSection;
  readonly activeChannelId: string;
  readonly activeThreadParentId: string | null;
  /** Whether the keyboard only passes over the chat, which stays unread then. */
  readonly isChatPreviewed: boolean;
  /** Goes up whenever a chat is opened from the search or a link, also the one that is open. */
  readonly chatOpenCount: number;
  readonly focusedChatMessage: FocusedChatMessage | null;
  readonly setActiveThreadParentId: (parentId: string | null) => void;
  /** The chat row that was picked in the Inbox and is not marked read yet. */
  readonly pickedRowId: string | null;
  readonly setPickedRowId: (id: string | null) => void;
}

/** The conversation on screen, as far as it is loaded. */
export interface OpenConversation {
  readonly channelId: string;
  /** False while it is only previewed, and once it was marked unread again. It stays unread then. */
  readonly isOpened: boolean;
  /** The same for the open thread, which is also read while the row leads to another place. */
  readonly isThreadOpened: boolean;
  readonly isCurrentVisitLoaded: boolean;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly threadParentId: string | null;
  /** False for a thread that came along with the row it is in. */
  readonly isThreadPicked: boolean;
  /** The message the open thread hangs under, then its replies. */
  readonly threadMessages: ReadonlyArray<ChatEntry>;
  /** Absent until it was read from the store once. */
  readonly details: ChannelDetailsView | null;
  readonly loading: ChatLoading;
  /** When what is loaded was asked for. Everything stored before then is in it. */
  readonly askedAtMs: number;
  /** The same for the open thread, which is loaded a moment after it was picked. */
  readonly threadAskedAtMs: number;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly hasOlderMessages: boolean;
  readonly loadOlderMessages: () => Promise<void>;
  readonly selectThread: (parentId: string | null) => void;
  /** Whether a thread or the details lie over its messages, as in a narrow window. */
  readonly isTimelineHidden: boolean;
  readonly setIsTimelineHidden: (isHidden: boolean) => void;
  /** Goes to one of its messages and lights it up. */
  readonly showMessage: (message: FocusedChatMessage) => void;
  /**
   * Goes to a message that is quoted, also when it was not downloaded yet or is in another
   * conversation. A thread that covers this one is closed when the message is not in it.
   */
  readonly openQuoted: (
    quoted: QuotedMessageView,
    press: {
      readonly isClick: boolean;
      readonly isCovered: () => boolean;
      readonly showElsewhere: (channelId: string, message: FocusedChatMessage) => void;
    },
  ) => Promise<void>;
}

type InboxFeed = Pick<
  ReturnType<typeof useInboxFeed>,
  | "selectedInboxItem"
  | "openedAs"
  | "openedMention"
  | "rowThreadId"
  | "isRowThreadPicked"
  | "pickRowThread"
  | "followRowThread"
  | "noteGoneTo"
>;

function describeVisit(place: OpenChatPlace, feed: InboxFeed): ChatVisit {
  const item = feed.selectedInboxItem;
  if (place.section === "chats") {
    return {
      id: place.activeChannelId.length > 0 ? `chats ${place.activeChannelId}` : "",
      channelId: place.activeChannelId,
      threadParentId: place.activeThreadParentId,
      openedMessage: place.focusedChatMessage,
    };
  }
  const isChatRow = place.section === "inbox" && item !== null && opensChat(item);
  return {
    id: isChatRow ? `inbox ${feed.openedAs}` : "",
    channelId: isChatRow ? (item.channelId ?? item.sender) : "",
    threadParentId: isChatRow ? feed.rowThreadId : null,
    openedMessage: null,
    reachesBackToMs: isChatRow ? feed.openedMention.at : undefined,
  };
}

interface PickedMessage {
  readonly visitId: string;
  readonly openCount: number;
  /** What the visit was opened for by then. Opening it for something else ends the pick. */
  readonly openedMessage: FocusedChatMessage | null;
  readonly reachesBackToMs: number | undefined;
  readonly message: FocusedChatMessage;
}

/** Keeps the message that was gone to within a conversation, for as long as the visit lasts. */
function usePickedMessage(
  { id, openedMessage, reachesBackToMs }: ChatVisit,
  { chatOpenCount: openCount }: OpenChatPlace,
  { noteGoneTo }: InboxFeed,
) {
  const [picked, setPicked] = useState<PickedMessage | null>(null);
  const isCurrent =
    picked !== null &&
    picked.visitId === id &&
    picked.openCount === openCount &&
    picked.openedMessage === openedMessage &&
    picked.reachesBackToMs === reachesBackToMs;
  if (picked !== null && !isCurrent) setPicked(null);
  return {
    pickedMessage: isCurrent ? picked.message : null,
    pickMessage: (message: FocusedChatMessage) => {
      noteGoneTo(message.messageId);
      setPicked({ visitId: id, openCount, openedMessage, reachesBackToMs, message });
    },
  };
}

/**
 * The message an Inbox row was opened for. It is scrolled to, and not marked like a search result.
 * A chat with one person opens at its end instead, where an answer may be under that message,
 * unless the row is for a reaction on it.
 */
function useRowMessage(
  visit: ChatVisit,
  loaded: Pick<OpenConversation, "messages" | "threadMessages">,
  opensAtEnd: boolean,
): FocusedChatMessage | null {
  const isOfRow = (message: ChatEntry) => message.createdAt === visit.reachesBackToMs;
  const replies = loaded.threadMessages.filter(({ id }) => id !== visit.threadParentId);
  const inThread = replies.find(isOfRow);
  const messageId = (inThread ?? loaded.messages.find(isOfRow))?.id;
  const threadParentId = inThread !== undefined ? visit.threadParentId : null;
  return useMemo(
    () =>
      messageId === undefined ? null : { messageId, threadParentId, isUnmarked: true, opensAtEnd },
    [messageId, threadParentId, opensAtEnd],
  );
}

/**
 * Marks the row that was picked read once its conversation is loaded, so the conversation can still
 * tell what was unread.
 */
function usePickedRowReading(place: OpenChatPlace, visit: ChatVisit, isLoaded: boolean): void {
  const { pickedRowId, setPickedRowId } = place;
  const isShown = pickedRowId !== null && visit.id === `inbox ${pickedRowId}` && isLoaded;
  useEffect(() => {
    if (!isShown) return;
    void callDaemonRpc("inbox.markRead", { id: pickedRowId }).catch(() => undefined);
    setPickedRowId(null);
  }, [isShown, pickedRowId, setPickedRowId]);
}

function isWithOnePerson(
  directMessages: ReadonlyArray<DirectMessageThread>,
  { channelId }: { readonly channelId: string },
): boolean {
  return directMessages.some(({ id, isGroup }) => id === channelId && !isGroup);
}

/**
 * Follows the open thread when its first message turns out to be a reply in an older one. Waits
 * while something is written in its box or was just sent from there, which belongs to the thread
 * that is open.
 */
function useMovedThread(
  { channelId, threadParentId }: ChatVisit,
  threadMessages: OpenConversation["threadMessages"],
  followThread: (parentId: string) => void,
): void {
  const olderParentId = threadMessages.find(({ id }) => id === threadParentId)?.parentId;
  const boxKey = chatDraftKey(channelId, threadParentId ?? undefined);
  const isWriting = useSyncExternalStore(subscribe, () => isStarted(readReply(boxKey)));
  const isSending = useSyncExternalStore(subscribe, () => hasTextsInPlace(boxKey));
  useEffect(() => {
    if (olderParentId === undefined || isWriting || isSending) return;
    moveEdits(boxKey, chatDraftKey(channelId, olderParentId));
    followThread(olderParentId);
  }, [channelId, boxKey, olderParentId, isWriting, isSending, followThread]);
}

/** Opens another thread in place of the open one. */
function createThreadFollower(place: OpenChatPlace, feed: InboxFeed): (parentId: string) => void {
  return (parentId) => {
    if (place.section !== "chats") return feed.followRowThread(parentId);
    place.setActiveThreadParentId(parentId);
  };
}

/** Opens a thread, or closes it. An unread row that leads to it is read, unless it was open already. */
function createThreadPicker(
  place: OpenChatPlace,
  feed: InboxFeed,
): (parentId: string | null) => void {
  if (place.section === "chats") return place.setActiveThreadParentId;
  const { pickRowThread, rowThreadId, selectedInboxItem: row, openedMention } = feed;
  return (parentId) => {
    pickRowThread(parentId);
    const isJustOpened = parentId !== null && parentId !== rowThreadId;
    const isOfRow = isJustOpened && parentId === openedMention.newestThreadId;
    if (row !== null && isOfRow) markOpenedRead(row);
  };
}

const NOT_OPENED = { isOpened: false, isThreadOpened: false };

/** Whether the conversation and the open thread are read while they are on screen. */
function describeOpened(
  place: OpenChatPlace,
  feed: InboxFeed,
): Pick<OpenConversation, "isOpened" | "isThreadOpened"> {
  const { newestThreadId, hasNewer, isNewerElsewhere } = feed.openedMention;
  const isUnread = feed.selectedInboxItem?.unread === true;
  const isRowRead = !isUnread && !isNewerElsewhere;
  const isOpened = place.section === "chats" ? !place.isChatPreviewed : isRowRead;
  const isRowElsewhere = hasNewer && feed.rowThreadId !== newestThreadId;
  return { isOpened, isThreadOpened: isOpened || isRowElsewhere };
}

/** Keeps the conversation that is open loaded, from the Inbox or the search, and says what is open. */
export function useOpenChat(
  place: OpenChatPlace,
  options: {
    readonly feed: InboxFeed;
    readonly directMessages: ReadonlyArray<DirectMessageThread>;
    readonly revision: number;
    readonly isPaused?: boolean;
  },
): OpenConversation {
  const { feed, directMessages, revision, isPaused = false } = options;
  const opened = describeVisit(place, feed);
  const { pickedMessage, pickMessage } = usePickedMessage(opened, place, feed);
  const visit = { ...opened, openedMessage: pickedMessage ?? opened.openedMessage };
  const loaded = useChatLoader(visit, revision);
  const { isNewerElsewhere, isReactedTo } = feed.openedMention;
  const opensAtEnd = !isReactedTo && isWithOnePerson(directMessages, visit);
  const rowMessage = useRowMessage(visit, loaded, opensAtEnd);
  const isLoaded = !isPaused && loaded.isCurrentVisitLoaded && !isNewerElsewhere;
  usePickedRowReading(place, visit, isLoaded);
  const [isTimelineHidden, setIsTimelineHidden] = useState(false);
  useItemInView(revision > 0, { ...place, ...feed, ...visit, isPaused, isTimelineHidden });
  const { openQuoted, forgetPress } = useQuotedMessage(visit);
  const isInChats = place.section === "chats";
  const selectThread = createThreadPicker(place, feed);
  useMovedThread(visit, loaded.threadMessages, createThreadFollower(place, feed));
  const showMessage = (message: FocusedChatMessage) => {
    pickMessage(message);
    if (message.threadParentId !== null) selectThread(message.threadParentId);
  };
  const showQuoted = (message: FocusedChatMessage, isCovered: () => boolean) => {
    showMessage(message);
    const isInThread =
      message.threadParentId !== null || message.messageId === visit.threadParentId;
    if (isCovered() && !isInThread) selectThread(null);
  };
  return {
    ...loaded,
    channelId: visit.channelId,
    ...(isPaused ? NOT_OPENED : describeOpened(place, feed)),
    threadParentId: visit.threadParentId,
    isThreadPicked: isInChats || feed.isRowThreadPicked,
    focusedMessage: visit.openedMessage ?? rowMessage,
    selectThread: (parentId) => {
      if (parentId !== null) forgetPress();
      selectThread(parentId);
    },
    isTimelineHidden,
    setIsTimelineHidden,
    showMessage,
    openQuoted: (quoted, { isClick, isCovered, showElsewhere }) =>
      openQuoted(quoted, {
        isClick,
        showMessage: (message) =>
          quoted.channelId === undefined
            ? showQuoted(message, isCovered)
            : showElsewhere(quoted.channelId, message),
      }),
  };
}
