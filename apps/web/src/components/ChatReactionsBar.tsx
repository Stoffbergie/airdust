import type { ChatEntry } from "../lib/workspaceTypes.ts";

/** Reactions under a message; pressing one adds or removes your own. */
export function ChatReactionsBar(props: {
  readonly reactions: ChatEntry["reactions"];
  readonly onToggleReaction: (emoji: string) => void;
}) {
  if (props.reactions.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {props.reactions.map((rx) => (
        <button
          key={rx.key ?? rx.emoji}
          type="button"
          aria-pressed={rx.meReacted}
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
