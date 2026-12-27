import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";
import { splitWebLinks } from "@airdust/shared/webLinks";

type Line = ReadonlyArray<ChatTextSpan>;

/** One item of a list. Deeper ones have more spaces in front of their marker. */
interface ChatListItem {
  readonly indent: number;
  readonly marker: string;
  readonly spans: Line;
}

/**
 * A paragraph or a list. Spaced ones had an empty line before them. A paragraph that goes on with
 * an entry of a list above it has the spaces of its `inset` in front, four more than the entry.
 */
export type ChatTextPart = { readonly isSpaced: boolean } & (
  | { readonly kind: "paragraph"; readonly inset: number; readonly spans: Line }
  | { readonly kind: "list"; readonly items: ReadonlyArray<ChatListItem> }
);

const CONTINUED = /^ {4,}/;
const LIST_MARKER = /^(\s*)([•◦▪*–-]|\d{1,4}[.)])\s+/;

/**
 * Makes links of the web addresses that were typed as plain text, not of a name that looks like
 * one.
 */
function linkAddresses(span: ChatTextSpan): Line {
  const isName = span.mention === true || span.channelId !== undefined;
  if (isName || span.href !== undefined || span.code === true) return [span];
  return splitWebLinks(span.text).map(({ text, href }) =>
    href === undefined ? { ...span, text } : { ...span, text, href },
  );
}

/** Keeps the pieces of one link together when its formatting changes halfway. */
export function groupLinks(spans: Line): ReadonlyArray<Line> {
  const groups: Array<Array<ChatTextSpan>> = [];
  for (const span of spans) {
    const last = groups.at(-1);
    if (span.href !== undefined && last?.[0]?.href === span.href) last.push(span);
    else groups.push([span]);
  }
  return groups;
}

function splitLines(spans: Line): ReadonlyArray<Line> {
  const lines: Array<Array<ChatTextSpan>> = [[]];
  for (const span of spans) {
    span.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text.length > 0) lines.at(-1)?.push(...linkAddresses({ ...span, text }));
    });
  }
  return lines;
}

/** Headings, code and links that start with a number stay whole. */
function readListItem(line: Line): ChatListItem | undefined {
  const [first, ...rest] = line;
  if (first === undefined || first.code === true || first.href !== undefined) return undefined;
  if (first.heading !== undefined) return undefined;
  const match = LIST_MARKER.exec(first.text);
  if (match === null) return undefined;
  const [prefix, spaces = "", marker = ""] = match;
  const text = first.text.slice(prefix.length);
  const itemSpans = text.length > 0 ? [{ ...first, text }, ...rest] : rest;
  return { indent: spaces.length, marker, spans: itemSpans };
}

function readInset(line: Line): number {
  return CONTINUED.exec(line[0]?.text ?? "")?.[0].length ?? 0;
}

function dropInset([first, ...rest]: Line): Line {
  return first === undefined
    ? []
    : [{ ...first, text: first.text.replace(CONTINUED, "") }, ...rest];
}

/** Adds a further line to the last item of a list, which is set in under it. */
function continueItem(items: ReadonlyArray<ChatListItem>, line: Line, lineBreak: string) {
  const last = items.at(-1);
  if (last === undefined || readInset(line) === 0) return undefined;
  const spans = [...last.spans, { text: lineBreak }, ...dropInset(line)];
  return [...items.slice(0, -1), { ...last, spans }];
}

function joinPart(
  previous: ChatTextPart,
  line: Line,
  { item, isSpaced }: { readonly item: ChatListItem | undefined; readonly isSpaced: boolean },
): ChatTextPart | undefined {
  if (previous.kind === "list" && item === undefined) {
    const items = continueItem(previous.items, line, isSpaced ? "\n\n" : "\n");
    return items && { ...previous, items };
  }
  if (isSpaced) return undefined;
  if (previous.kind === "list") {
    return item && { ...previous, items: [...previous.items, item] };
  }
  const isSameHeading = previous.spans[0]?.heading === line[0]?.heading;
  if (item === undefined && isSameHeading && previous.inset === readInset(line)) {
    return { ...previous, spans: [...previous.spans, { text: "\n" }, ...dropInset(line)] };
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
    const previous = parts.at(-1);
    const joined = previous && joinPart(previous, line, { item, isSpaced });
    if (joined !== undefined) parts[parts.length - 1] = joined;
    else if (item !== undefined) parts.push({ kind: "list", isSpaced, items: [item] });
    else {
      const spans = dropInset(line);
      parts.push({ kind: "paragraph", isSpaced, inset: readInset(line), spans });
    }
    isSpaced = false;
  }
  return parts;
}

/** The length of the longest marker in a list. */
export function readMarkerLength(items: ReadonlyArray<ChatListItem>): number {
  return Math.max(...items.map((item) => item.marker.length));
}

/** The same for the last list before a block, which the text of that block may go on with. */
export function readMarkerLengthBefore(blocks: ReadonlyArray<ChatBodyBlock>, index: number) {
  const list = blocks
    .slice(0, index)
    .filter((block) => block.kind === "text")
    .flatMap((block) => splitChatText(block.spans))
    .findLast((part) => part.kind === "list");
  return list && readMarkerLength(list.items);
}
