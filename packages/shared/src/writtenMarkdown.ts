import type { WrittenSpan, WrittenText } from "@airdust/contracts";

const NUMBER = /^(?<number>[1-9]\d{0,2})\. /;

type Style = Omit<WrittenSpan, "text">;

const IN_BRACKETS = String.raw`\((?:\([^()\s]*\)|[^()\s])*\)`;
const URL = String.raw`(?:https?:\/\/|mailto:)(?:${IN_BRACKETS}|(?!\]\()[^)\s])+`;
/** The label and address of a link, inside which a mark does not end what is around it. */
const ANY_LINK = String.raw`\[[^[\]\n]+\]\(${URL}\)`;
const LINK = String.raw`\[(?<label>[^[\]\n]+)\]\((?<href>${URL})\)`;
const ANY_CODE = "`[^`\\n]+`";
/** What a mark goes around whole, whatever stands in it. */
const WHOLE = `${ANY_CODE}|${ANY_LINK}`;
const BOLD = String.raw`\*\*(?=\S)(?<bold>(?:${WHOLE}|(?!${WHOLE})[^*\n])+)(?<=\S)\*\*`;
const UNDERLINE = String.raw`<u>(?<underline>(?:(?!<\/u>)[^\n]){1,10000})<\/u>`;
const ITALIC = String.raw`(?<![^\s(])_(?<italic>(?:${WHOLE}|(?!${WHOLE})[^_\n])+)_(?=$|[\s).,!?;:])`;
/** Code, in which a mark is only a letter. */
const CODE = `(?<code>${ANY_CODE})`;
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

const FENCE = /^(?<quote>>?) {0,3}(?<fence>`{3,})(?<language>[^`]*)$/;

/**
 * Tells of each line that is code what kind of line the code stands in. Code goes from one line of
 * three or more backticks to the next that is at least as long, or to the end of its quote.
 */
export function findCodeKinds(
  lines: ReadonlyArray<string>,
): ReadonlyArray<"text" | "quote" | undefined> {
  let open = { quote: "", fence: "" };
  return lines.map((line) => {
    if (open.quote !== "" && !line.startsWith(">")) open = { quote: "", fence: "" };
    const { quote = "", fence = "", language = "" } = FENCE.exec(line)?.groups ?? {};
    const { quote: openQuote, fence: openFence } = open;
    if (openFence === "") {
      if (fence === "") return undefined;
      open = { quote, fence };
      return quote === "" ? "text" : "quote";
    }
    const isBare = fence.length >= openFence.length && language.trim() === "";
    if (isBare && quote === openQuote) open = { quote: "", fence: "" };
    return openQuote === "" ? "text" : "quote";
  });
}

function readCode(line: string, kind: "text" | "quote"): WrittenText[number] {
  const text = kind === "quote" ? line.replace(/^> ?/, "") : line;
  return { kind, spans: text === "" ? [] : [{ text }] };
}

/**
 * Reads the marks mail was written with up to 0.2.2, and that agents write it with: `**bold**`,
 * `_italic_`, `<u>underline</u>`, `- list` or `• list`, `1. list`, `> quote` and
 * `[label](https://...)`. Marks inside code, between backticks or lines of three or more, stay as
 * they are.
 */
export function readMarkdown(text: string): WrittenText {
  const lines = text.split(/\r\n?|\n/);
  const codeKinds = findCodeKinds(lines);
  return lines.map((line, index) => {
    const codeKind = codeKinds[index];
    if (codeKind !== undefined) return readCode(line, codeKind);
    if (/^[-•] /.test(line)) return { kind: "item", spans: readSpans(line.slice(2), {}) };
    if (line.startsWith("> ")) return { kind: "quote", spans: readSpans(line.slice(2), {}) };
    const { 0: marker = "", groups } = NUMBER.exec(line) ?? {};
    const spans = readSpans(line.slice(marker.length), {});
    if (groups === undefined) return { kind: "text", spans };
    return { kind: "number", spans, number: Number(groups["number"]) };
  });
}
