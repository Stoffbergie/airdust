import { useContext } from "react";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { type OwnEmojiCatalog, useOwnEmojiCatalog } from "../lib/ownEmoji.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { OwnEmoji } from "./ui/own-emoji.tsx";

const EMOJI_NAME = /^:?([\p{L}\p{N}_+' -]+):?$/u;

function ReactionGlyph(props: {
  readonly emoji: string;
  readonly accountId: string | undefined;
  readonly ownEmoji: OwnEmojiCatalog;
}) {
  const { emoji, accountId, ownEmoji } = props;
  const [, emojiName] = EMOJI_NAME.exec(emoji) ?? [];
  if (emojiName === undefined) {
    return <span className="text-[16px] leading-none">{emoji}</span>;
  }
  if (accountId?.startsWith("slack:") === true && ownEmoji.names.has(emojiName)) {
    return (
      <OwnEmoji
        accountId={accountId}
        name={emojiName}
        version={ownEmoji.version}
        alt={emojiName}
        title={emojiName}
        className="size-4 shrink-0"
        fallbackClassName="max-w-[16ch] truncate"
      />
    );
  }
  return (
    <span className="max-w-[16ch] truncate" title={emojiName}>
      {emojiName}
    </span>
  );
}

function ReactionLabel(props: {
  readonly reaction: ChatEntry["reactions"][number];
  readonly accountId: string | undefined;
  readonly ownEmoji: OwnEmojiCatalog;
}) {
  return (
    <>
      <ReactionGlyph
        emoji={props.reaction.emoji}
        accountId={props.accountId}
        ownEmoji={props.ownEmoji}
      />
      <span className="tabular-nums">{props.reaction.count}</span>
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
  const { accountId, revision } = useContext(ChatPersonContext);
  const ownEmoji = useOwnEmojiCatalog(accountId, revision);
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
          <ReactionLabel reaction={reaction} accountId={accountId} ownEmoji={ownEmoji} />
        </button>
      ))}
    </div>
  );
}
