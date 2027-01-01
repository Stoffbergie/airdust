import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { readMarkdown } from "@airdust/shared/writing/writtenMarkdown";
import { groupNeighbours, markLine, markWords } from "@airdust/shared/writing/writtenText";

const STYLES = ["href", "bold", "underline", "italic"] as const;
type Style = (typeof STYLES)[number];

function addMark(words: string, style: Style, value: string | boolean): string {
  if (style === "bold") return markWords(words, "**");
  if (style === "italic") return markWords(words, "_");
  const inner = words.trim();
  if (inner === "") return words;
  const marked = style === "href" ? `[${inner}](${String(value)})` : `<u>${inner}</u>`;
  return words.replace(inner, () => marked);
}

function writeSpans(
  spans: ReadonlyArray<WrittenSpan>,
  [style, ...others]: ReadonlyArray<Style> = STYLES,
): string {
  if (style === undefined) return spans.map(({ text }) => text).join("");
  return groupNeighbours(spans, (span) => span[style] || undefined)
    .map((group) => {
      const words = writeSpans(group, others);
      const value = group[0]?.[style] || undefined;
      return value === undefined ? words : addMark(words, style, value);
    })
    .join("");
}

/** Describes each letter with how it looks. A space looks the same in any style. */
function describeLooks(written: WrittenText): string {
  const lines = written.map(({ kind, number, spans }) => {
    const letters = spans.flatMap(({ text, emoji: _emoji, ...style }) => {
      const look = [...STYLES, "mentionId" as const, "fileId" as const].map(
        (name) => style[name] || "",
      );
      return Array.from(text, (letter) => (letter.trim() === "" ? letter : [letter, ...look]));
    });
    return [kind, kind === "number" ? (number ?? 1) : 0, letters];
  });
  return JSON.stringify(lines);
}

/**
 * Writes a message with the marks that `readMarkdown` reads, and tells whether reading it again
 * gives the same message. That is not so for a mark in the middle of a word, for example.
 */
export function writeMarkdown(written: WrittenText): {
  readonly text: string;
  readonly isExact: boolean;
} {
  const text = written
    .map((line) => {
      const marker = markLine(line, { text: "", item: "- ", quote: "> " });
      return `${marker}${writeSpans(line.spans)}`;
    })
    .join("\n");
  return { text, isExact: describeLooks(readMarkdown(text)) === describeLooks(written) };
}
