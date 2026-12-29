import type { ChatMessageView, ChatTextSpan } from "@airdust/contracts";
import { splitWebLinks } from "@airdust/shared/webLinks";

import { splitMatchedWords } from "./matchedWords.ts";

function isListMarker(text: string, start: number, end: number): boolean {
  return /(?:^|\n)\s*$/.test(text.slice(0, start)) && /^[.)]\s/.test(text.slice(end));
}

function boldInSpan(
  span: ChatTextSpan,
  words: ReadonlyArray<string>,
  exactWords: ReadonlySet<string>,
): ReadonlyArray<ChatTextSpan> {
  const isName = span.mention === true || span.channelId !== undefined;
  if (isName || splitWebLinks(span.text).some(({ href }) => href !== undefined)) return [span];
  const pieces = splitMatchedWords(span.text, words, { exactWords });
  const hasMatchedMarker = pieces.some(
    ({ start, text, isMatched }) =>
      isMatched && isListMarker(span.text, start, start + text.length),
  );
  if (hasMatchedMarker) return [span];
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
