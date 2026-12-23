import { ArrowUp, SmilePlus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import { formatReplyCount } from "../lib/chatReplyLabel.ts";
import { resizeTextarea } from "../lib/resizeTextarea.ts";
import { sendDraft, useIsSending, useSavedReply } from "../lib/savedDrafts.ts";
import { useConversationReading, useOpenedThread } from "../lib/useConversationReading.ts";
import { useTimelineScroll } from "../lib/useTimelineScroll.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatDeliveryNote } from "./ChatDeliveryNote.tsx";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import { ChatReactionsBar } from "./ChatReactionsBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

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

function ThreadParent({
  parentMessage,
  onToggleReaction,
}: {
  readonly parentMessage: ChatEntry;
  readonly onToggleReaction: (emoji: string) => void;
}) {
  return (
    <div className="mb-4 border-b border-hairline pb-4">
      <div className="flex items-start gap-2.5">
        <AvatarBadge
          initials={parentMessage.initials}
          tint={parentMessage.tint}
          avatarUrl={parentMessage.avatarUrl}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[13.5px] font-semibold text-ink">{parentMessage.author}</span>
            <span className="text-[11.5px] text-ink-muted tabular-nums">{parentMessage.time}</span>
          </div>
          <div className="mt-1 text-[13.5px] leading-[1.52] text-ink">
            <ChatMessageContent msg={parentMessage} />
          </div>
          <ChatReactionsBar
            reactions={parentMessage.reactions}
            onToggleReaction={onToggleReaction}
          />
        </div>
      </div>
    </div>
  );
}

function ThreadReplyRow({
  reply,
  focused,
  onToggleReaction,
}: {
  readonly reply: ChatEntry;
  readonly focused: boolean;
  readonly onToggleReaction: (emoji: string) => void;
}) {
  return (
    <div
      data-chat-message={reply.id}
      className={`group -mx-2 flex items-start gap-2.5 rounded-[8px] px-2 py-1 ${focused ? "bg-surface-hover" : ""}`}
    >
      <AvatarBadge
        initials={reply.initials}
        tint={reply.tint}
        avatarUrl={reply.avatarUrl}
        size="sm"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-[13px] font-semibold text-ink">{reply.author}</span>
          <span className="text-[11.5px] text-ink-muted tabular-nums">{reply.time}</span>
        </div>
        <div className="mt-0.5 text-[13.5px] leading-[1.5] text-ink-secondary">
          <ChatMessageContent msg={reply} />
        </div>
        <ChatDeliveryNote msg={reply} />
        <ChatReactionsBar reactions={reply.reactions} onToggleReaction={onToggleReaction} />
      </div>
      {reply.delivery === undefined && (
        <button
          type="button"
          aria-label="Add thumbs up reaction"
          onClick={() => onToggleReaction("👍")}
          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted opacity-0 group-hover:opacity-100 hover:bg-surface-hover hover:text-ink focus-visible:opacity-100"
        >
          <SmilePlus size={13} />
        </button>
      )}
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
        <span className="text-[14px] font-semibold text-ink">
          {replyTotal === 0 ? "Thread" : `Thread · ${formatReplyCount(replyTotal)}`}
        </span>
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
        <div ref={scroll.contentRef} className="px-5 py-4">
          {parentMessage !== undefined && (
            <ThreadParent
              parentMessage={parentMessage}
              onToggleReaction={(emoji) => props.onToggleReaction(parentMessage.id, emoji)}
            />
          )}
          {isMissingSome && (isLoading || hasProblem) && (
            <div className="mb-4 text-[12.5px] text-ink-muted">
              {isLoading ? "Loading replies…" : "Not all replies could be loaded."}
            </div>
          )}
          <div className="space-y-2">
            {replies.map((reply) => (
              <ThreadReplyRow
                key={reply.id}
                reply={reply}
                focused={reply.id === focusedMessage?.messageId}
                onToggleReaction={(emoji) => props.onToggleReaction(reply.id, emoji)}
              />
            ))}
          </div>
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
