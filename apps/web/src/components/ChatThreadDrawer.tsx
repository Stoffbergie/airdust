import { type RefObject, useEffect, useRef } from "react";

import { CHAT_COLUMN } from "../lib/chatColumn.ts";
import { chatDraftKey } from "../lib/chatDelivery.ts";
import { formatReplyCount } from "../lib/chatReplyLabel.ts";
import { useConversationReading, useOpenedThread } from "../lib/useConversationReading.ts";
import { useOlderFiles } from "../lib/useOlderFiles.ts";
import { useTimelineScroll } from "../lib/useTimelineScroll.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatDividerLine } from "./ChatDividerLine.tsx";
import { type ChatMessageActions, ChatMessageList } from "./ChatMessageList.tsx";
import { ChatSidePane } from "./ChatSidePane.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";

interface ChatThreadDrawerProps {
  readonly channelId: string;
  readonly channelName: string;
  readonly parentId: string;
  /** Absent when only its replies were downloaded. */
  readonly parentMessage: ChatEntry | undefined;
  readonly replies: ReadonlyArray<ChatEntry>;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly revision: number;
  readonly allowSend: boolean;
  readonly actions: ChatMessageActions;
  readonly messageBoxRef: RefObject<HTMLTextAreaElement | null>;
  readonly onEnableSend: () => void;
  readonly onSendReply: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onClose: () => void;
}

/** Holds the reading place in a thread and marks its mention read once the end is on screen. */
function useThreadScroll(props: ChatThreadDrawerProps) {
  const { channelId, parentId, replies, focusedMessage } = props;
  const newestReply = replies.at(-1);
  const newestMessageId = newestReply?.id ?? "";
  const scroll = useTimelineScroll({
    oldestMessageId: parentId,
    newestMessageId,
    openedMessage: focusedMessage,
    isNewestSending: newestReply?.delivery?.state === "sending",
  });
  useConversationReading({
    channelId,
    threadParentId: parentId,
    newestMessageId,
    isNewestVisible: scroll.isNewestVisible,
  });
  return scroll;
}

const LOADING_NOTE = "Loading replies…";

/** What the thread says about replies that are not here. */
function describeMissingReplies(
  props: ChatThreadDrawerProps,
  loadStatus: ReturnType<typeof useOpenedThread>,
): string | undefined {
  const { parentMessage, replies } = props;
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

function useFocusedInput() {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }, []);
  return inputRef;
}

/** A message and its replies, beside the conversation it is in. */
export function ChatThreadDrawer(props: ChatThreadDrawerProps) {
  const { channelId, parentId, parentMessage, replies } = props;
  const loadStatus = useOpenedThread(channelId, parentId, props.revision);
  const scroll = useThreadScroll(props);
  useOlderFiles(channelId, parentMessage ? [parentMessage, ...replies] : replies, props.revision);
  const inputRef = useFocusedInput();
  const missingNote = describeMissingReplies(props, loadStatus);
  const deliveredCount = replies.filter((reply) => reply.delivery === undefined).length;
  const replyTotal = Math.max(parentMessage?.replyCount ?? 0, deliveredCount);
  const threadActions = { ...props.actions, onOpenThread: undefined };

  return (
    <ChatSidePane
      title="Thread"
      note={props.channelName}
      closeLabel="Close thread"
      messageBoxRef={props.messageBoxRef}
      onClose={props.onClose}
    >
      <div
        ref={scroll.viewportRef}
        onScroll={scroll.onScroll}
        className="flex-1 overflow-y-auto [overflow-anchor:none]"
      >
        <div ref={scroll.contentRef} className={`pb-3 ${CHAT_COLUMN}`}>
          {parentMessage !== undefined && (
            <ChatMessageList messages={[parentMessage]} actions={threadActions} />
          )}
          {replyTotal > 0 && <ChatDividerLine label={formatReplyCount(replyTotal)} />}
          {missingNote !== undefined && (
            <p
              className={`mt-3 pl-10 text-[13px] text-ink-muted ${missingNote === LOADING_NOTE ? "airdust-late" : ""}`}
            >
              {missingNote}
            </p>
          )}
          <ChatMessageList
            messages={replies}
            shownDay={parentMessage?.dayLabel}
            focusedMessageId={props.focusedMessage?.messageId}
            actions={threadActions}
          />
        </div>
      </div>
      <LockedComposerBar
        isChat
        draftKey={chatDraftKey(channelId, parentId)}
        inputRef={inputRef}
        placeholder="Reply in thread..."
        lockedAccount=""
        allowSend={props.allowSend}
        onEnableSend={props.onEnableSend}
        onSend={(body, _recipients, _files, sendId) =>
          props.onSendReply({ sendId, channelId, parentId, body })
        }
      />
    </ChatSidePane>
  );
}
