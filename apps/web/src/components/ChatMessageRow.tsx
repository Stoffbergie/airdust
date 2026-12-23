import { MessageSquareReply, ThumbsUp } from "lucide-react";

import { describeReplies } from "../lib/chatReplyLabel.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatDeliveryNote } from "./ChatDeliveryNote.tsx";
import { ChatMessageContent } from "./ChatMessageContent.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatReactionsBar } from "./ChatReactionsBar.tsx";
import { AvatarBadge } from "./ui/avatar-badge.tsx";

const ACTION_BUTTON =
  "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-ink-muted hover:bg-surface-selected hover:text-ink";

function RowActions(props: {
  readonly onOpenThread: (() => void) | undefined;
  readonly onLike: (() => void) | undefined;
  /** Without a name on its first line, a row has words where the buttons would be. */
  readonly isAboveRow: boolean;
}) {
  if (props.onOpenThread === undefined && props.onLike === undefined) return null;
  return (
    <div
      className={`pointer-events-none absolute right-2 inline-flex rounded-[7px] border border-hairline bg-[var(--sheet-canvas)] p-px opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 ${props.isAboveRow ? "-top-6" : "-top-2"}`}
    >
      {props.onLike !== undefined && (
        <button
          type="button"
          aria-label="Toggle thumbs up reaction"
          onClick={props.onLike}
          className={ACTION_BUTTON}
        >
          <ThumbsUp size={14} strokeWidth={2} />
        </button>
      )}
      {props.onOpenThread !== undefined && (
        <button
          type="button"
          aria-label="Reply in thread"
          onClick={props.onOpenThread}
          className={ACTION_BUTTON}
        >
          <MessageSquareReply size={14} strokeWidth={2} />
        </button>
      )}
    </div>
  );
}

function ThreadLink(props: { readonly msg: ChatEntry; readonly onOpen: () => void }) {
  const { msg } = props;
  const label = describeReplies(msg);
  if (label === undefined) return null;
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="mt-1.5 mb-1 flex h-6 cursor-pointer items-center gap-2 border-l border-hairline-strong pl-3 text-[12.5px] font-medium text-ink-secondary hover:text-ink"
    >
      {msg.replierAvatars.length > 0 && (
        <span className="inline-flex -space-x-1.5">
          {msg.replierAvatars.map((face, index) => (
            <AvatarBadge key={`${msg.id}-replier-${String(index)}`} {...face} size="sm" />
          ))}
        </span>
      )}
      {label}
    </button>
  );
}

function RowHeading(props: {
  readonly msg: ChatEntry;
  readonly isSending: boolean;
  readonly isMarked: boolean;
}) {
  const { msg, isSending } = props;
  return (
    <div className="flex items-baseline gap-2 leading-5">
      <span className="truncate text-[14px] font-semibold text-ink">
        {msg.isSelf ? "You" : msg.author}
      </span>
      <span
        className={`shrink-0 text-[12px] tabular-nums group-hover:text-ink-secondary ${props.isMarked ? "text-ink-secondary" : "text-ink-muted"}`}
      >
        {isSending ? "Sending" : msg.time}
      </span>
    </div>
  );
}

/** One message, the same in a conversation, a thread and the inbox. */
export function ChatMessageRow(props: {
  readonly msg: ChatEntry;
  /** False when it follows another message of the same person closely. */
  readonly isGroupStart: boolean;
  readonly isMarked: boolean;
  readonly actions: ChatMessageActions;
}) {
  const { msg, isGroupStart, actions } = props;
  const { onOpenThread, onToggleReaction } = actions;
  const isSending = msg.delivery?.state === "sending";
  const isDelivered = msg.delivery === undefined;
  const openThread =
    onOpenThread === undefined ? undefined : () => onOpenThread(msg.parentId ?? msg.id);
  const react =
    onToggleReaction === undefined || !isDelivered
      ? undefined
      : (emoji: string) => onToggleReaction(msg.id, emoji);
  return (
    <div
      className={`group relative -mx-2 flex rounded-[8px] px-2 py-[3px] ${isGroupStart ? "mt-3.5" : "mt-0.5"} ${
        props.isMarked ? "bg-surface-hover" : "hover:bg-surface-subtle"
      }`}
    >
      <div className="w-10 shrink-0">
        {isGroupStart ? (
          <AvatarBadge
            initials={msg.initials}
            tint={msg.tint}
            avatarUrl={msg.avatarUrl}
            size="md"
          />
        ) : (
          <span className="text-[10.5px] leading-[22px] text-ink-secondary tabular-nums opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
            {msg.time}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {isSending && !isGroupStart && <span className="sr-only">Sending</span>}
        {isGroupStart && <RowHeading msg={msg} isSending={isSending} isMarked={props.isMarked} />}
        <div className={`text-[14px] leading-[22px] ${isSending ? "text-ink-muted" : "text-ink"}`}>
          <ChatMessageContent msg={msg} onOpenChannel={actions.onOpenChannel} />
        </div>
        <ChatDeliveryNote msg={msg} />
        <ChatReactionsBar reactions={msg.reactions} onToggleReaction={react} />
        {openThread !== undefined && <ThreadLink msg={msg} onOpen={openThread} />}
      </div>
      {isDelivered && (
        <RowActions
          onOpenThread={openThread}
          isAboveRow={!isGroupStart}
          onLike={react === undefined ? undefined : () => react("👍")}
        />
      )}
    </div>
  );
}
