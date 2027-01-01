import { useContext } from "react";

import { OwnEmoji } from "../../ui/icons/own-emoji.tsx";
import { ChatPersonContext } from "../chat/people/chatPersonContext.ts";
import { useOwnEmojiCatalog } from "./ownEmoji.ts";

const EMOJI_NAME = /^:?([\p{L}\p{N}_+' -]+):?$/u;

/** The emoji of a reaction: a sign, the picture a workspace made, or its name without one. */
export function ReactionEmoji(props: {
  readonly emoji: string;
  /** Leaves out the name on hover, where a card opens there. */
  readonly isUntitled?: boolean | undefined;
}) {
  const { emoji, isUntitled = false } = props;
  const { accountId, revision } = useContext(ChatPersonContext);
  const ownEmoji = useOwnEmojiCatalog(accountId, revision);
  const [, emojiName] = EMOJI_NAME.exec(emoji) ?? [];
  if (emojiName === undefined) {
    return <span className="text-[16px] leading-none">{emoji}</span>;
  }
  if (ownEmoji.names.has(emojiName)) {
    return (
      <OwnEmoji
        accountId={accountId}
        name={emojiName}
        version={ownEmoji.version}
        alt={emojiName}
        title={isUntitled ? undefined : emojiName}
        className="size-4 shrink-0"
        fallbackClassName="max-w-[16ch] truncate"
      />
    );
  }
  return (
    <span className="max-w-[16ch] truncate" title={isUntitled ? undefined : emojiName}>
      {emojiName}
    </span>
  );
}
