import type { ChatTextSpan } from "@airdust/contracts";

import { splitWebLinks } from "./webLinks.ts";

type Line = ReadonlyArray<ChatTextSpan>;

/** One item of a list. Deeper ones have more spaces in front of their marker. */
interface ChatListItem {
  readonly indent: number;
  readonly marker: string;
  readonly spans: Line;
}

/** A paragraph or a list. Spaced ones had an empty line before them. */
export type ChatTextPart = { readonly isSpaced: boolean } & (
  | { readonly kind: "paragraph"; readonly spans: Line }
  | { readonly kind: "list"; readonly items: ReadonlyArray<ChatListItem> }
);

const GOES_ON = /^[\w/%#&=-]/;
const LIST_MARKER = /^(\s*)([•◦▪*–-]|\d{1,3}[.)])\s+/;

/** Makes links of the web addresses typed as plain text, unless one goes on in the next span. */
function linkAddresses(line: Line): Line {
  return line.flatMap((span, index) => {
    const isPlain = span.href === undefined && span.channelId === undefined && span.code !== true;
    if (!isPlain) return [span];
    const goesOn = GOES_ON.test(line[index + 1]?.text ?? "");
    return splitWebLinks(span.text).map(({ text, start, href }) => {
      const isCutOff = goesOn && start + text.length === span.text.length;
      return href === undefined || isCutOff ? { ...span, text } : { ...span, text, href };
    });
  });
}

function splitLines(spans: Line): ReadonlyArray<Line> {
  const lines: Array<Array<ChatTextSpan>> = [[]];
  for (const span of spans) {
    span.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text.length > 0) lines.at(-1)?.push({ ...span, text });
    });
  }
  return lines.map(linkAddresses);
}

/** Code and links that start with a number stay whole. */
function readListItem(line: Line): ChatListItem | undefined {
  const [first, ...rest] = line;
  if (first === undefined || first.code === true || first.href !== undefined) return undefined;
  const match = LIST_MARKER.exec(first.text);
  if (match === null) return undefined;
  const [prefix, spaces = "", marker = ""] = match;
  const text = first.text.slice(prefix.length);
  const itemSpans = text.length > 0 ? [{ ...first, text }, ...rest] : rest;
  return { indent: spaces.length, marker, spans: itemSpans };
}

function joinPart(previous: ChatTextPart, line: Line, item: ChatListItem | undefined) {
  if (previous.kind === "list" && item !== undefined) {
    return { ...previous, items: [...previous.items, item] };
  }
  if (previous.kind === "paragraph" && item === undefined) {
    return { ...previous, spans: [...previous.spans, { text: "\n" }, ...line] };
  }
  return undefined;
}

/** Splits message text into paragraphs and lists, so that each can be set apart and indented. */
export function splitChatText(spans: Line): ReadonlyArray<ChatTextPart> {
  const parts: Array<ChatTextPart> = [];
  let isSpaced = false;
  for (const line of splitLines(spans)) {
    if (line.every((span) => span.text.trim().length === 0)) {
      isSpaced = parts.length > 0;
      continue;
    }
    const item = readListItem(line);
    const previous = isSpaced ? undefined : parts.at(-1);
    const joined = previous === undefined ? undefined : joinPart(previous, line, item);
    if (joined !== undefined) parts[parts.length - 1] = joined;
    else if (item !== undefined) parts.push({ kind: "list", isSpaced, items: [item] });
    else parts.push({ kind: "paragraph", isSpaced, spans: line });
    isSpaced = false;
  }
  return parts;
}
