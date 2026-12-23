import type { ChatEntry } from "../lib/workspaceTypes.ts";

const EMOJI_NAME = /^:?([\p{L}\p{N}_+' -]+):?$/u;

function ReactionLabel({ reaction }: { readonly reaction: ChatEntry["reactions"][number] }) {
  const [, emojiName] = EMOJI_NAME.exec(reaction.emoji) ?? [];
  return (
    <>
      {emojiName === undefined ? (
        <span className="text-[15px] leading-none text-ink">{reaction.emoji}</span>
      ) : (
        <span className="max-w-[16ch] truncate" title={emojiName}>
          {emojiName}
        </span>
      )}
      <span className="tabular-nums">{reaction.count}</span>
    </>
  );
}

/** Reactions under a message. Your own stand on a fill; pressing one adds or removes yours. */
export function ChatReactionsBar(props: {
  readonly reactions: ChatEntry["reactions"];
  /** Absent where a message can only be read. */
  readonly onToggleReaction: ((emoji: string) => void) | undefined;
}) {
  const { reactions, onToggleReaction } = props;
  if (reactions.length === 0) return null;
  return (
    <div className="mt-1 -ml-1.5 flex flex-wrap items-center gap-0.5">
      {reactions.map((reaction) => (
        <button
          key={reaction.key ?? reaction.emoji}
          type="button"
          disabled={onToggleReaction === undefined}
          aria-pressed={reaction.meReacted}
          onClick={() => onToggleReaction?.(reaction.emoji)}
          className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[12px] enabled:cursor-pointer ${
            reaction.meReacted
              ? "bg-ink/7 font-semibold text-ink"
              : "font-medium text-ink-secondary enabled:hover:bg-ink/4 enabled:hover:text-ink"
          }`}
        >
          <ReactionLabel reaction={reaction} />
        </button>
      ))}
    </div>
  );
}
