import type { RefObject } from "react";

import type { StageChatMessageInput } from "../../../workspace/workspaceChatActions.ts";
import type { ChatEntry, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { writeInBox } from "../../writing/editor/writeInBox.ts";
import { useOlderFiles } from "../details/useOlderFiles.ts";
import { type ChatMessageActions, ChatMessageList } from "../messages/ChatMessageList.tsx";
import { isHiddenMessage, useWithDeletions } from "../messages/messageDeletions.ts";
import type { OwnLook } from "../people/chatPersonContext.ts";
import { ChatMessageBox } from "./ChatMessageBox.tsx";
import { ChatRepliesStart } from "./ChatRepliesStart.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { ChatSidePane } from "./ChatSidePane.tsx";
import type { ChatLoading } from "./useChatLoader.ts";
import { useOpenedThread } from "./useConversationReading.ts";
import { useLitCount } from "./useLitCount.ts";
import { useSteady } from "./useSteady.ts";
import { useThreadBox } from "./useThreadBox.ts";
import { useWithSending } from "./useWithSending.ts";

interface ChatThreadDrawerProps {
  readonly channelId: string;
  readonly accountId: string | undefined;
  readonly parentId: string;
  /** Absent when only its replies were downloaded. */
  readonly parentMessage: ChatEntry | undefined;
  readonly replies: ReadonlyArray<ChatEntry>;
  readonly self: OwnLook;
  readonly askedAtMs: number;
  readonly loading: ChatLoading;
  readonly focusedMessage: FocusedChatMessage | null;
  /** False while it is only previewed. It stays unread then. */
  readonly isOpened: boolean;
  /**
   * Takes the focus each time this changes. It is 0 for a thread that came along with its
   * conversation, so the keys keep moving through the list.
   */
  readonly focusCount: number;
  readonly revision: number;
  readonly allowSend: boolean;
  /** Whether a reply quotes one of its messages, as in a Teams chat, which has no threads. */
  readonly isThreadedByQuotes: boolean;
  readonly actions: ChatMessageActions;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly onEnableSend: () => void;
  readonly onSendReply: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onClose: () => void;
}

const LOADING_NOTE = "Loading replies…";
const DELETED_NOTE = "This message was deleted.";

/** What the thread says about replies that are not here. */
function describeMissingReplies(
  props: ChatThreadDrawerProps,
  loadStatus: ReturnType<typeof useOpenedThread>,
): string | undefined {
  const { parentMessage, replies } = props;
  if (parentMessage === undefined && replies.length === 0 && loadStatus === "empty") {
    return DELETED_NOTE;
  }
  const deliveredCount = replies.filter((reply) => reply.delivery === undefined).length;
  const isStartMissing = parentMessage === undefined && loadStatus !== "loading";
  const isMissingSome = isStartMissing || (parentMessage?.replyCount ?? 0) > deliveredCount;
  if (!isMissingSome) return undefined;
  if (loadStatus === "loading") return LOADING_NOTE;
  if (loadStatus === "loaded" && deliveredCount === 0) return LOADING_NOTE;
  return ["unreachable", "failed"].includes(loadStatus)
    ? "Not all replies could be loaded."
    : undefined;
}

/** Puts the day of the first reply beside the reply count, when it is not that of the message. */
function describeRepliesDay(
  { parentMessage, replies }: ChatThreadDrawerProps,
  hasEveryReply: boolean,
) {
  const parentDay = parentMessage?.dayLabel;
  const firstReplyDay = replies[0]?.dayLabel ?? parentDay;
  const isOtherDay = hasEveryReply && parentDay !== undefined && firstReplyDay !== parentDay;
  return isOtherDay
    ? { note: firstReplyDay, shownDay: firstReplyDay }
    : { note: undefined, shownDay: parentDay };
}

/** A message and its replies, beside the conversation it is in. */
export function ChatThreadDrawer(props: ChatThreadDrawerProps) {
  const { channelId, parentId, parentMessage, self, askedAtMs } = props;
  const replies = useWithSending(props.replies, { channelId, parentId, self, askedAtMs });
  const loadStatus = useOpenedThread(channelId, parentId, props.revision);
  const parents = parentMessage ? [parentMessage] : [];
  const messages = [...parents, ...replies];
  const shownParents = useWithDeletions(parents, askedAtMs);
  const shownReplies = useWithDeletions(replies, askedAtMs);
  useOlderFiles(channelId, messages, props.revision);
  const { isThreadedByQuotes, focusCount } = props;
  const box = useThreadBox({ channelId, parentId, messages, isThreadedByQuotes, focusCount });
  const litCount = useLitCount(props.focusedMessage);
  const missingNote = describeMissingReplies(props, loadStatus);
  const deliveredCount = replies.filter((reply) => reply.delivery === undefined).length;
  const hiddenCount = shownReplies.filter(isHiddenMessage).length;
  const replyTotal = Math.max(parentMessage?.replyCount ?? 0, deliveredCount) - hiddenCount;
  const repliesDay = describeRepliesDay(props, replyTotal > 0 && missingNote === undefined);
  const threadActions = useSteady<ChatMessageActions>({
    ...props.actions,
    onOpenThread: undefined,
    onReply: box.onReply,
    onWriteText: box.canReply
      ? (text: string) => writeInBox(box.boxKey, box.inputRef, text)
      : undefined,
    boxKey: props.actions.boxKey && box.boxKey,
  });

  return (
    <ChatSidePane
      title="Thread"
      closeLabel="Close thread"
      focusCount={props.focusCount}
      messageBoxRef={props.messageBoxRef}
      onClose={props.onClose}
    >
      <ChatScrollArea
        channelId={channelId}
        threadParentId={parentId}
        isOpened={props.isOpened}
        isLoadedEmpty={loadStatus === "empty"}
        messages={replies}
        openedMessage={props.focusedMessage}
      >
        {parentMessage !== undefined && (
          <ChatMessageList
            messages={shownParents}
            focusedMessage={props.focusedMessage}
            litCount={litCount}
            actions={threadActions}
          />
        )}
        <ChatRepliesStart
          total={replyTotal}
          day={repliesDay.note}
          missingNote={missingNote}
          isLate={missingNote === LOADING_NOTE}
          loading={props.loading}
        />
        <ChatMessageList
          messages={shownReplies}
          shownDay={repliesDay.shownDay}
          focusedMessage={props.focusedMessage}
          litCount={litCount}
          actions={threadActions}
        />
      </ChatScrollArea>
      {box.canReply && (
        <ChatMessageBox
          channelId={channelId}
          parentId={parentId}
          messages={messages}
          isLoading={loadStatus === "loading" || missingNote === LOADING_NOTE}
          boxRef={box.inputRef}
          accountId={props.accountId}
          label="Reply in thread"
          placeholder={box.placeholder}
          allowSend={props.allowSend}
          onEnableSend={props.onEnableSend}
          onSend={props.onSendReply}
        />
      )}
    </ChatSidePane>
  );
}
