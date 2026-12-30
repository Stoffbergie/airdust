import type { WrittenSpan, WrittenText } from "@airdust/contracts";

type Style = Omit<WrittenSpan, "text">;

const IN_BRACKETS = String.raw`\((?:\([^()\s]*\)|[^()\s])*\)`;
const URL = String.raw`(?:https?:\/\/|mailto:)(?:${IN_BRACKETS}|(?!\]\()[^)\s])+`;
/** The label and address of a link, inside which a mark does not end what is around it. */
const ANY_LINK = String.raw`\[[^[\]\n]+\]\(${URL}\)`;
const LINK = String.raw`\[(?<label>[^[\]\n]+)\]\((?<href>${URL})\)`;
const BOLD = String.raw`\*\*(?=\S)(?<bold>(?:${ANY_LINK}|(?!${ANY_LINK})[^*\n])+)(?<=\S)\*\*`;
const UNDERLINE = String.raw`<u>(?<underline>(?:(?!<\/u>)[^\n]){1,10000})<\/u>`;
const ITALIC = String.raw`(?<![^\s(])_(?<italic>(?:${ANY_LINK}|(?!${ANY_LINK})[^_\n])+)_(?=$|[\s).,!?;:])`;
/** Code, in which a mark is only a letter. */
const CODE = "(?<code>`[^`\\n]+`)";
const INLINE = new RegExp([CODE, LINK, BOLD, UNDERLINE, ITALIC].join("|"), "g");

function readStyled(groups: Record<string, string | undefined>, style: Style) {
  const { code, label, href, bold, underline, italic } = groups;
  if (code !== undefined) return [{ ...style, text: code }];
  if (label !== undefined) return readSpans(label, { ...style, href });
  if (bold !== undefined) return readSpans(bold, { ...style, bold: true });
  if (underline !== undefined) return readSpans(underline, { ...style, underline: true });
  return readSpans(italic ?? "", { ...style, italic: true });
}

function readSpans(text: string, style: Style): ReadonlyArray<WrittenSpan> {
  const spans: Array<WrittenSpan> = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > cursor) spans.push({ ...style, text: text.slice(cursor, match.index) });
    spans.push(...readStyled(match.groups ?? {}, style));
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) spans.push({ ...style, text: text.slice(cursor) });
  return spans;
}

/**
 * Reads the marks mail was written with up to 0.2.2, and that agents write it with: `**bold**`,
 * `_italic_`, `<u>underline</u>`, `- list` or `• list`, `> quote` and `[label](https://...)`. Marks
 * inside code, between backticks or lines of three or more, stay as they are.
 */
export function readMarkdown(text: string): WrittenText {
  let openFence = "";
  return text.split(/\r\n?|\n/).map((line) => {
    const [, fence = "", language = ""] = /^(`{3,})([^`]*)$/.exec(line) ?? [];
    const isEnd = fence.length >= openFence.length && language.trim() === "";
    const isFence = fence !== "" && (openFence === "" || isEnd);
    const isCode = isFence || openFence !== "";
    if (isFence) openFence = openFence === "" ? fence : "";
    if (isCode) return { kind: "text", spans: line === "" ? [] : [{ text: line }] };
    if (/^[-•] /.test(line)) return { kind: "item", spans: readSpans(line.slice(2), {}) };
    if (line.startsWith("> ")) return { kind: "quote", spans: readSpans(line.slice(2), {}) };
    return { kind: "text", spans: readSpans(line, {}) };
  });
}
