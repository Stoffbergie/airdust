import type { ChatBodyBlock, ChatTextSpan, WrittenLine, WrittenText } from "@airdust/contracts";
import { trimWritten } from "@airdust/shared/writtenText";

const BULLET = /^• /;

function toLine(kind: "text" | "quote", spans: ReadonlyArray<ChatTextSpan>): WrittenLine {
  const [first] = spans;
  const isItem = kind === "text" && first !== undefined && BULLET.test(first.text);
  return {
    kind: isItem ? "item" : kind,
    spans: spans
      .map(({ bold, italic, underline, href, personId: mentionId, text }, index) => ({
        bold,
        italic,
        underline,
        href,
        mentionId,
        text: isItem && index === 0 ? text.replace(BULLET, "") : text,
      }))
      .filter(({ text }) => text.length > 0),
  };
}

function toLines({ kind, spans }: ChatBodyBlock): WrittenText {
  const lines: Array<Array<ChatTextSpan>> = [[]];
  for (const span of spans) {
    span.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text.length > 0) lines.at(-1)?.push({ ...span, text });
    });
  }
  const isEmpty = (line: ReadonlyArray<ChatTextSpan>) =>
    line.every(({ text }) => text.trim().length === 0);
  return lines
    .map((line) => (isEmpty(line) ? [] : line))
    .map((line) => toLine(kind === "quote" ? "quote" : "text", line));
}

/**
 * Turns a message into text for the message box, which knows fewer kinds of formatting, without the
 * empty lines around it. Whoever uses it has to check that nothing of the message went missing.
 */
export function toEditableText(blocks: ReadonlyArray<ChatBodyBlock>): WrittenText {
  return trimWritten(blocks.flatMap(toLines));
}
