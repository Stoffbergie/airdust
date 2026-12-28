import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ReactionEmoji } from "./ReactionEmoji.tsx";

/** Reactions under a message. Your own stand on a darker fill; pressing one adds or removes yours. */
export function ChatReactionsBar(props: {
  readonly reactions: ChatEntry["reactions"];
  /** Absent where a message can only be read. */
  readonly onToggleReaction: ((emoji: string) => void) | undefined;
}) {
  const { reactions, onToggleReaction } = props;
  if (reactions.length === 0) return null;
  return (
    <div className="mt-1 -ml-1 flex flex-wrap items-center gap-1">
      {reactions.map((reaction) => (
        <button
          key={reaction.key ?? reaction.emoji}
          type="button"
          disabled={onToggleReaction === undefined}
          aria-pressed={reaction.meReacted}
          onClick={() => onToggleReaction?.(reaction.emoji)}
          className={`inline-flex h-6 items-center gap-[5px] rounded-full pr-[9px] pl-1.5 text-[12px] font-semibold text-ink enabled:cursor-pointer ${
            reaction.meReacted ? "bg-soft-strong" : "bg-ink/4 enabled:hover:bg-ink/8"
          }`}
        >
          <ReactionEmoji emoji={reaction.emoji} />
          <span className="tabular-nums">{reaction.count}</span>
        </button>
      ))}
    </div>
  );
}
