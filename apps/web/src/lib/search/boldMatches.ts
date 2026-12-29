import type { ChatMessageView, ChatTextSpan } from "@airdust/contracts";
import { splitWebLinks } from "@airdust/shared/webLinks";

import { splitMatchedWords } from "./matchedWords.ts";

function isListNumber(text: string, start: number, end: number): boolean {
  const isAtLineStart = /(?:^|\n)\s*-?$/.test(text.slice(0, start));
  return (
    isAtLineStart && /^\d+[.)]\s/.test(text.slice(start)) && /^\d*[.)]\s/.test(text.slice(end))
  );
}

function boldInSpan(
  span: ChatTextSpan,
  words: ReadonlyArray<string>,
  exactWords: ReadonlySet<string>,
): ReadonlyArray<ChatTextSpan> {
  const isName = span.mention === true || span.channelId !== undefined;
  if (isName || splitWebLinks(span.text).some(({ href }) => href !== undefined)) return [span];
  const pieces = splitMatchedWords(span.text, words, { exactWords });
  const hasMatchedNumber = pieces.some(
    ({ start, text, isMatched }) =>
      isMatched && isListNumber(span.text, start, start + text.length),
  );
  if (hasMatchedNumber) return [span];
  return pieces.map(({ text, isMatched }) =>
    isMatched ? { ...span, text, bold: true } : { ...span, text },
  );
}

/** Makes the words that were looked for bold in a message. Names and links stay whole. */
export function boldMatches(
  message: ChatMessageView,
  words: ReadonlyArray<string>,
  exactWords: ReadonlySet<string>,
): ChatMessageView {
  const blocks = message.blocks.map((block) => ({
    ...block,
    spans: block.spans.flatMap((span) => boldInSpan(span, words, exactWords)),
  }));
  return { ...message, blocks };
}
