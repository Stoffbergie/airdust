import type { ChatEntry } from "../lib/workspaceTypes.ts";

const EMOJI_NAME = /^:?([\p{L}\p{N}_+' -]+):?$/u;

function ReactionLabel({ reaction }: { readonly reaction: ChatEntry["reactions"][number] }) {
  const [, emojiName] = EMOJI_NAME.exec(reaction.emoji) ?? [];
  return (
    <>
      {emojiName === undefined ? (
        <span className="text-[16px] leading-none">{reaction.emoji}</span>
      ) : (
        <span className="max-w-[16ch] truncate" title={emojiName}>
          {emojiName}
        </span>
      )}
      <span className="tabular-nums">{reaction.count}</span>
    </>
  );
}

/** Reactions under a message. Your own stand on a darker fill; pressing one adds or removes yours. */
export function ChatReactionsBar(props: {
  readonly reactions: ChatEntry["reactions"];
  /** Absent where a message can only be read. */
  readonly onToggleReaction: ((emoji: string) => void) | undefined;
}) {
  const { reactions, onToggleReaction } = props;
  if (reactions.length === 0) return null;
  return (
    <div className="mt-1.5 -ml-1 flex flex-wrap items-center gap-1">
      {reactions.map((reaction) => (
        <button
          key={reaction.key ?? reaction.emoji}
          type="button"
          disabled={onToggleReaction === undefined}
          aria-pressed={reaction.meReacted}
          onClick={() => onToggleReaction?.(reaction.emoji)}
          className={`inline-flex h-[26px] items-center gap-[5px] rounded-[13px] pr-[9px] pl-1.5 text-[12px] font-semibold text-ink enabled:cursor-pointer ${
            reaction.meReacted ? "bg-ink/12" : "bg-ink/4 enabled:hover:bg-ink/8"
          }`}
        >
          <ReactionLabel reaction={reaction} />
        </button>
      ))}
    </div>
  );
}
