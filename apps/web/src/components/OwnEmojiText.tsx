import { useContext } from "react";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { useOwnEmojiCatalog } from "../lib/ownEmoji.ts";
import { OwnEmoji } from "./ui/own-emoji.tsx";

const EMOJI_NAME = /:([\p{L}\p{N}_+'-]+):/u;

/** Text of a message, with the emoji the workspace made itself as pictures. */
export function OwnEmojiText(props: { readonly text: string }) {
  const { accountId, revision } = useContext(ChatPersonContext);
  const { names, version } = useOwnEmojiCatalog(accountId, revision);
  const [before = "", name, ...rest] = props.text.split(EMOJI_NAME);
  if (name === undefined) return props.text;
  const after = props.text.slice(before.length + name.length + 2);
  if (!names.has(name)) {
    return (
      <>
        {`${before}:${name}`}
        <OwnEmojiText text={`:${after}`} />
      </>
    );
  }
  return (
    <>
      {before}
      <OwnEmoji
        accountId={accountId}
        name={name}
        version={version}
        alt={`:${name}:`}
        title={`:${name}:`}
        className="inline-block size-[1.4em] align-[-0.3em]"
        fallbackClassName=""
      />
      {rest.length > 0 && <OwnEmojiText text={after} />}
    </>
  );
}
