import { useContext } from "react";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { useOwnEmojiCatalog } from "../lib/ownEmoji.ts";
import { OwnEmoji } from "./ui/own-emoji.tsx";

const EMOJI_NAME = /^:?([\p{L}\p{N}_+' -]+):?$/u;

/** The emoji of a reaction: a sign, the picture a workspace made, or its name without one. */
export function ReactionEmoji({ emoji }: { readonly emoji: string }) {
  const { accountId, revision } = useContext(ChatPersonContext);
  const ownEmoji = useOwnEmojiCatalog(accountId, revision);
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
