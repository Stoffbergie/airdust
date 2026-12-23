import { ArrowUp, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";
import { chatDraftKey } from "../lib/chatDelivery.ts";
import { formatReplyCount } from "../lib/chatReplyLabel.ts";
import { resizeTextarea } from "../lib/resizeTextarea.ts";
import { sendDraft, useIsSending, useSavedReply } from "../lib/savedDrafts.ts";
import { useConversationReading, useOpenedThread } from "../lib/useConversationReading.ts";
import { useTimelineScroll } from "../lib/useTimelineScroll.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatDividerLine } from "./ChatDividerLine.tsx";
import { ChatMessageList } from "./ChatMessageList.tsx";

interface ChatThreadDrawerProps {
  readonly channelId: string;
  readonly parentId: string;
  /** Absent when only its replies were downloaded. */
  readonly parentMessage: ChatEntry | undefined;
  readonly replies: ReadonlyArray<ChatEntry>;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly workspaceLabel: string;
  readonly revision: number;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
  readonly onSendReply: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onClose: () => void;
}

function ThreadComposerInput(props: {
  readonly replyText: string;
  readonly canSubmit: boolean;
  readonly workspaceLabel: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => resizeTextarea(inputRef.current));
  useEffect(() => {
    const input = inputRef.current;
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }, []);
  return (
    <div className="px-4 pt-2 pb-[18px]">
      <div className="flex items-end gap-2 rounded-[11px] border border-[var(--composer-border)] bg-[var(--composer-bg)] px-3 py-2 focus-within:border-ink/40">
        <textarea
          ref={inputRef}
          rows={1}
          value={props.replyText}
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              props.onSubmit();
            }
          }}
          aria-label="Reply in thread"
          placeholder="Reply in thread..."
          className="min-w-0 flex-1 resize-none border-0 bg-transparent py-[2px] text-[13.5px] leading-[20px] text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none"
        />
        {props.workspaceLabel.length > 0 && (
          <span className="hidden text-[11px] leading-[24px] text-ink-muted xl:inline">
            {props.workspaceLabel}
          </span>
        )}
        <button
          type="button"
          disabled={!props.canSubmit}
          onClick={props.onSubmit}
          aria-label="Send thread reply"
          className={`airdust-press inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
            props.canSubmit
              ? "cursor-pointer bg-accent text-accent-fg"
              : "cursor-not-allowed bg-[var(--composer-idle-send)] text-ink-muted"
          }`}
        >
          <ArrowUp size={13} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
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

/** Right-side Thread Drawer matching Doop `05b` (392px white sheet, 54px header, parent card). */
export function ChatThreadDrawer(props: ChatThreadDrawerProps) {
  const { channelId, parentId, parentMessage, replies, focusedMessage } = props;
  const draftKey = chatDraftKey(channelId, parentId);
  const saved = useSavedReply(draftKey);
  const replyText = saved.text;
  const loadStatus = useOpenedThread(channelId, parentId, props.revision);
  const scroll = useThreadScroll(props);
  const delivered = replies.filter((reply) => reply.delivery === undefined);
  const replyCount = parentMessage?.replyCount ?? 0;
  const missingReplies = replyCount - delivered.length;
  const replyTotal = Math.max(replyCount, delivered.length);
  const isLoading = loadStatus === "loading" || (loadStatus === "loaded" && delivered.length === 0);
  const hasProblem = loadStatus === "unreachable" || loadStatus === "failed";
  const isStartMissing = parentMessage === undefined && loadStatus !== "loading";
  const isMissingSome = isStartMissing || missingReplies > 0;
  const submitting = useIsSending(draftKey);
  const canSubmit = !submitting && replyText.trim().length > 0;

  const actions = { onToggleReaction: props.onToggleReaction };
  const handleSend = () => {
    if (!canSubmit) return;
    void sendDraft(draftKey, async () => {
      const body = replyText.trim();
      const ok = await props.onSendReply({ sendId: saved.id, channelId, parentId, body });
      if (ok) saved.clearSent({ text: replyText, attachments: [] });
    });
  };

  return (
    <aside className="flex w-[392px] max-w-[46%] shrink-0 flex-col border-l border-hairline bg-[var(--sheet-canvas)]">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-5">
        <span className="text-[14px] font-semibold text-ink">Thread</span>
        <button
          type="button"
          onClick={props.onClose}
          aria-label="Close thread"
          className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
        >
          <X size={15} strokeWidth={2} />
        </button>
      </header>
      <div
        ref={scroll.viewportRef}
        onScroll={scroll.onScroll}
        className="flex-1 overflow-y-auto [overflow-anchor:none]"
      >
        <div ref={scroll.contentRef} className="px-5 pb-4">
          {parentMessage !== undefined && (
            <ChatMessageList messages={[parentMessage]} actions={actions} />
          )}
          {replyTotal > 0 && <ChatDividerLine label={formatReplyCount(replyTotal)} />}
          {isMissingSome && (isLoading || hasProblem) && (
            <div className={`mt-3 text-[13px] text-ink-muted ${CHAT_TEXT_EDGE}`}>
              {isLoading ? "Loading replies…" : "Not all replies could be loaded."}
            </div>
          )}
          <ChatMessageList
            messages={replies}
            shownDay={parentMessage?.dayLabel}
            focusedMessageId={focusedMessage?.messageId}
            actions={actions}
          />
        </div>
      </div>
      <ThreadComposerInput
        replyText={replyText}
        canSubmit={canSubmit}
        workspaceLabel={props.workspaceLabel}
        onChange={(text) => saved.update({ text })}
        onSubmit={handleSend}
      />
    </aside>
  );
}
