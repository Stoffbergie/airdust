import { ArrowUp, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { formatReplyCount } from "../lib/chatReplyLabel.ts";
import { resizeTextarea } from "../lib/resizeTextarea.ts";
import { sendDraft, useIsSending, useSavedReply } from "../lib/savedDrafts.ts";
import { useScrollToMessage } from "../lib/useScrollToMessage.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatDeliveryNote } from "./ChatDeliveryNote.tsx";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

interface ChatThreadDrawerProps {
  readonly draftKey: string;
  readonly parentMessage: ChatEntry | undefined;
  readonly replies: ReadonlyArray<ChatEntry>;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly workspaceLabel: string;
  readonly onAddReply: (body: string) => Promise<boolean> | void;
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

/** Right-side Thread Drawer matching Doop `05b` (392px white sheet, 54px header, parent card). */
export function ChatThreadDrawer({
  draftKey,
  parentMessage,
  replies,
  focusedMessage,
  workspaceLabel,
  onAddReply,
  onClose,
}: ChatThreadDrawerProps) {
  const saved = useSavedReply(draftKey);
  const replyText = saved.text;
  const delivered = replies.filter((reply) => reply.delivery === undefined);
  const submitting = useIsSending(draftKey);
  const focusedRef = useScrollToMessage(focusedMessage, replies);
  const canSubmit = !submitting && replyText.trim().length > 0;

  const handleSend = () => {
    if (!canSubmit) return;
    void sendDraft(draftKey, async () => {
      const ok = await onAddReply(replyText.trim());
      if (ok !== false) saved.clearSent({ text: replyText, attachments: [] });
    });
  };

  return (
    <aside className="flex w-[392px] max-w-[46%] shrink-0 flex-col border-l border-hairline bg-[var(--sheet-canvas)]">
      <header className="flex h-[54px] shrink-0 items-center justify-between border-b border-hairline px-5">
        <span className="text-[14px] font-semibold text-ink">
          Thread · {formatReplyCount(delivered.length)}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close thread"
          className="airdust-press inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-[var(--toolbar-icon)] hover:bg-surface-selected hover:text-ink"
        >
          <X size={15} strokeWidth={2} />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {parentMessage !== undefined && (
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
                  <span className="text-[13.5px] font-semibold text-ink">
                    {parentMessage.author}
                  </span>
                  <span className="text-[11.5px] text-ink-muted tabular-nums">
                    {parentMessage.time}
                  </span>
                </div>
                <div className="mt-1 text-[13.5px] leading-[1.52] text-ink">
                  <ChatMessageContent msg={parentMessage} />
                </div>
              </div>
            </div>
          </div>
        )}
        <div className="space-y-2">
          {replies.map((reply) => (
            <div
              key={reply.id}
              ref={reply.id === focusedMessage?.messageId ? focusedRef : undefined}
              className={`-mx-2 flex items-start gap-2.5 rounded-[8px] px-2 py-1 ${reply.id === focusedMessage?.messageId ? "bg-surface-hover" : ""}`}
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
              </div>
            </div>
          ))}
        </div>
      </div>
      <ThreadComposerInput
        replyText={replyText}
        canSubmit={canSubmit}
        workspaceLabel={workspaceLabel}
        onChange={(text) => saved.update({ text })}
        onSubmit={handleSend}
      />
    </aside>
  );
}
