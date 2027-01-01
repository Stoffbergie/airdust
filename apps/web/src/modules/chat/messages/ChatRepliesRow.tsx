import { AvatarBadge } from "../../../ui/icons/avatar-badge.tsx";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { describeLastReply, describeReplies } from "../conversation/chatReplyLabel.ts";

/**
 * The thread under a message: who wrote in it, how many replies, and the last one, on hover or
 * while something in it is unread.
 */
export function ChatRepliesRow(props: { readonly msg: ChatEntry; readonly onOpen: () => void }) {
  const { msg } = props;
  const label = describeReplies(msg);
  if (label === undefined) return null;
  const lastReply = describeLastReply(msg);
  const isUnread = msg.unreadReplies !== undefined;
  return (
    <button
      type="button"
      title={lastReply}
      onClick={props.onOpen}
      className={`group/replies mt-1 -ml-2 flex max-w-full cursor-pointer items-center gap-[9px] rounded-[9px] py-[3px] pr-3 pl-2 text-[13px] leading-[22px] font-semibold transition-colors duration-[180ms] ease-out ${isUnread ? "bg-soft text-ink hover:bg-soft-strong focus-visible:bg-soft-strong" : "text-ink-secondary hover:bg-ink/5 focus-visible:bg-ink/5"}`}
    >
      {msg.replierAvatars.length > 0 && (
        <span className="flex shrink-0 -space-x-1.5">
          {msg.replierAvatars.map((face, index) => (
            <span
              key={`${msg.id}-replier-${String(index)}`}
              className="flex rounded-full ring-2 ring-[var(--sheet-canvas)]"
            >
              <AvatarBadge {...face} size="reply" />
            </span>
          ))}
        </span>
      )}
      <span className="shrink-0">{label}</span>
      <span
        className={`truncate font-normal tabular-nums ${isUnread ? "text-ink-secondary" : "text-ink-muted opacity-0 transition-opacity duration-[180ms] ease-out group-hover/replies:opacity-100 group-focus-visible/replies:opacity-100"}`}
      >
        {lastReply}
      </span>
    </button>
  );
}
