import type { ChatMessageView } from "@airdust/contracts";

import { splitMatchedWords } from "./matchedWords.ts";

/** Makes the words that were looked for bold in a message. Names and channels stay whole. */
export function boldMatches(
  message: ChatMessageView,
  words: ReadonlyArray<string>,
  exactWords: ReadonlySet<string>,
): ChatMessageView {
  const blocks = message.blocks.map((block) => ({
    ...block,
    spans: block.spans.flatMap((span) => {
      if (span.mention === true || span.channelId !== undefined) return span;
      return splitMatchedWords(span.text, words, { exactWords }).map(({ text, isMatched }) =>
        isMatched ? { ...span, text, bold: true } : { ...span, text },
      );
    }),
  }));
  return { ...message, blocks };
}
