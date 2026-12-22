import { MessageSquareReply, SmilePlus } from "lucide-react";

import { describeReplies } from "../lib/chatReplyLabel.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatDeliveryNote } from "./ChatDeliveryNote.tsx";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

function ChatReactionsBar(props: {
  readonly reactions: ChatEntry["reactions"];
  readonly onToggleReaction: (emoji: string) => void;
}) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {props.reactions.map((rx) => (
        <button
          key={rx.emoji}
          type="button"
          onClick={() => props.onToggleReaction(rx.emoji)}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] transition-colors ${
            rx.meReacted
              ? "border-accent/40 bg-surface-selected font-semibold text-ink"
              : "border-hairline bg-surface-subtle text-ink-secondary hover:border-hairline-strong"
          }`}
        >
          <span>{rx.emoji}</span>
          <span className="tabular-nums">{rx.count}</span>
        </button>
      ))}
    </div>
  );
}

const MESSAGE_ACTION =
  "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-hover hover:text-ink";

function MessageActions(props: {
  readonly onOpenThread: (() => void) | undefined;
  readonly onToggleReaction: (emoji: string) => void;
}) {
  return (
    <div className="absolute top-1 right-2 inline-flex rounded-full bg-[var(--sheet-canvas)] opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
      <button
        type="button"
        aria-label="Add thumbs up reaction"
        onClick={() => props.onToggleReaction("👍")}
        className={MESSAGE_ACTION}
      >
        <SmilePlus size={13} />
      </button>
      {props.onOpenThread !== undefined && (
        <button
          type="button"
          aria-label="Reply in thread"
          onClick={props.onOpenThread}
          className={MESSAGE_ACTION}
        >
          <MessageSquareReply size={13} />
        </button>
      )}
    </div>
  );
}

/**
 * Single chat message row supporting 5-minute compact grouping, reactions, and stacked replier
 * avatars matching Doop `05` message density.
 */
export function ChatMessageRow({
  msg,
  focused,
  onOpenThread,
  onToggleReaction,
}: {
  readonly msg: ChatEntry;
  readonly focused: boolean;
  /** Absent where messages have no threads of their own. */
  readonly onOpenThread?: (() => void) | undefined;
  readonly onToggleReaction: (emoji: string) => void;
}) {
  const repliesLabel = describeReplies(msg);
  return (
    <div
      className={`group relative rounded-[8px] px-2.5 py-[7px] transition-colors ${
        focused || msg.highlighted ? "bg-surface-hover" : "hover:bg-surface-subtle/70"
      } ${msg.compact ? "pt-0.5" : ""}`}
    >
      <div className="flex items-start gap-2.5">
        {msg.compact ? (
          <div className="w-[30px] shrink-0 pt-0.5 text-right text-[10.5px] text-ink-muted tabular-nums opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
            {msg.time}
          </div>
        ) : (
          <div className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center">
            <AvatarBadge
              initials={msg.initials}
              tint={msg.tint}
              avatarUrl={msg.avatarUrl}
              size="md"
            />
          </div>
        )}
        <div className="min-w-0 flex-1">
          {!msg.compact && (
            <div className="flex items-baseline gap-2">
              <span className="text-[13.5px] font-semibold text-ink">{msg.author}</span>
              <span className="text-[11.5px] text-ink-muted tabular-nums">{msg.time}</span>
            </div>
          )}
          <div className="mt-0.5 text-[14px] leading-[1.52] text-ink">
            <ChatMessageContent msg={msg} />
          </div>
          <ChatDeliveryNote msg={msg} />
          {msg.reactions.length > 0 && (
            <ChatReactionsBar reactions={msg.reactions} onToggleReaction={onToggleReaction} />
          )}
          {repliesLabel !== undefined && onOpenThread !== undefined && (
            <button
              type="button"
              onClick={onOpenThread}
              className="mt-2 inline-flex cursor-pointer items-center gap-2 border-l border-hairline-strong pl-2.5 text-[12px] font-medium text-ink-secondary hover:text-ink"
            >
              {msg.replierAvatars.length > 0 && (
                <span className="inline-flex -space-x-1.5">
                  {msg.replierAvatars.map((rep, idx) => (
                    <AvatarBadge
                      key={`${msg.id}-rep-${String(idx)}`}
                      initials={rep.initials}
                      tint={rep.tint}
                      avatarUrl={rep.avatarUrl}
                      size="sm"
                    />
                  ))}
                </span>
              )}
              <span>{repliesLabel}</span>
            </button>
          )}
        </div>
      </div>
      {msg.delivery === undefined && (
        <MessageActions onOpenThread={onOpenThread} onToggleReaction={onToggleReaction} />
      )}
    </div>
  );
}
