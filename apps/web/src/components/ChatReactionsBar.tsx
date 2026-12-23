import type { ChatEntry } from "../lib/workspaceTypes.ts";

/** Reactions under a message; pressing one adds or removes your own. */
export function ChatReactionsBar(props: {
  readonly reactions: ChatEntry["reactions"];
  /** Absent where a message can only be read. */
  readonly onToggleReaction: ((emoji: string) => void) | undefined;
}) {
  if (props.reactions.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {props.reactions.map((rx) => (
        <button
          key={rx.key ?? rx.emoji}
          type="button"
          aria-pressed={rx.meReacted}
          disabled={props.onToggleReaction === undefined}
          onClick={() => props.onToggleReaction?.(rx.emoji)}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] transition-colors enabled:cursor-pointer ${
            rx.meReacted
              ? "border-accent/40 bg-surface-selected font-semibold text-ink"
              : "border-hairline bg-surface-subtle text-ink-secondary enabled:hover:border-hairline-strong"
          }`}
        >
          <span>{rx.emoji}</span>
          <span className="tabular-nums">{rx.count}</span>
        </button>
      ))}
    </div>
  );
}
