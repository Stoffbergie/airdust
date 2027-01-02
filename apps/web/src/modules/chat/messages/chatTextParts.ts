import type { ChatBodyBlock, ChatTextSpan, QuotedMessageView } from "@airdust/contracts";
import { splitWebLinks } from "@airdust/shared/links/webLinks";

type Line = ReadonlyArray<ChatTextSpan>;

/**
 * One item of a list. Deeper ones have more spaces in front of their marker. One without a marker
 * goes on with an item from before the deeper ones above it.
 */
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

/** Four spaces in front of a marker are one level deeper. */
export const CONTINUED_SPACES = 4;
const CONTINUED = /^ {4,}/;
/** The length of a number with three digits and the sign behind it. */
const COMMON_MARKER_LENGTH = 4;
const LIST_MARKER = /^(\s*)([•◦▪*–-]|-?\d{1,9}[.)])\s+/;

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
  const [first] = line;
  if (first === undefined || first.code === true) return 0;
  return CONTINUED.exec(first.text)?.[0].length ?? 0;
}

function dropSpaces([first, ...rest]: Line, count: number): Line {
  if (first === undefined) return [];
  const text = first.text.slice(count);
  return text.length > 0 ? [{ ...first, text }, ...rest] : rest;
}

/** Adds a further line to a list, under the item it is set in for. */
function continueList(items: ReadonlyArray<ChatListItem>, line: Line, lineBreak: string) {
  const last = items.at(-1);
  const inset = readInset(line);
  if (last === undefined || inset === 0) return undefined;
  if (inset <= last.indent) {
    const indent = inset - CONTINUED_SPACES;
    return [...items, { indent, marker: "", spans: dropSpaces(line, inset) }];
  }
  const words = dropSpaces(line, Math.min(inset, last.indent + CONTINUED_SPACES));
  const spans = [...last.spans, { text: lineBreak }, ...words];
  return [...items.slice(0, -1), { ...last, spans }];
}

/** Reads a line as a paragraph. Spaces in front mean something only where a list goes on. */
function readParagraph(line: Line, mayGoOn: boolean) {
  const inset = mayGoOn ? readInset(line) : 0;
  return { inset, spans: dropSpaces(line, inset) };
}

/** A higher number is a year or the like, unless the list above counts that far. */
function isEntryAfter(previous: ChatTextPart | undefined, { indent, marker }: ChatListItem) {
  if (marker.length <= COMMON_MARKER_LENGTH) return true;
  if (previous?.kind !== "list") return indent === 0;
  return previous.items.some(
    (item) => item.indent === indent && item.marker.length >= marker.length - 1,
  );
}

function joinPart(
  previous: ChatTextPart,
  line: Line,
  { item, isSpaced }: { readonly item: ChatListItem | undefined; readonly isSpaced: boolean },
): ChatTextPart | undefined {
  if (previous.kind === "list" && item === undefined) {
    const items = continueList(previous.items, line, isSpaced ? "\n\n" : "\n");
    return items && { ...previous, items };
  }
  if (isSpaced) return undefined;
  if (previous.kind === "list") {
    return item && { ...previous, items: [...previous.items, item] };
  }
  const { inset, spans } = readParagraph(line, previous.inset > 0);
  const isSameHeading = previous.spans[0]?.heading === spans[0]?.heading;
  if (item === undefined && isSameHeading && previous.inset === inset) {
    return { ...previous, spans: [...previous.spans, { text: "\n" }, ...spans] };
  }
  return undefined;
}

/**
 * Splits message text into paragraphs and lists, so that each can be set apart and indented. Text
 * that follows a list may start with more words of its last item.
 */
export function splitChatText(spans: Line, followsList = false): ReadonlyArray<ChatTextPart> {
  const parts: Array<ChatTextPart> = [];
  let isSpaced = false;
  for (const line of splitLines(spans)) {
    if (line.every((span) => span.text.trim().length === 0)) {
      isSpaced = parts.length > 0;
      continue;
    }
    const previous = parts.at(-1);
    const entry = readListItem(line);
    const item = entry && isEntryAfter(previous, entry) ? entry : undefined;
    const joined = previous && joinPart(previous, line, { item, isSpaced });
    if (joined !== undefined) parts[parts.length - 1] = joined;
    else if (item !== undefined) parts.push({ kind: "list", isSpaced, items: [item] });
    else {
      const isInset = previous?.kind === "paragraph" && previous.inset > 0;
      const mayGoOn = previous === undefined ? followsList : isInset;
      parts.push({ kind: "paragraph", isSpaced, ...readParagraph(line, mayGoOn) });
    }
    isSpaced = false;
  }
  return parts;
}

/** The length of the longest marker in a list. */
export function readMarkerLength(items: ReadonlyArray<ChatListItem>): number {
  return Math.max(...items.map((item) => item.marker.length));
}

/** Whether a quote was passed on from a conversation that is not here. */
export function isQuotedFromElsewhere(quoted: QuotedMessageView | undefined): boolean {
  return quoted !== undefined && quoted.messageId === undefined;
}

/** Names each part of a message by its kind, the same before and after the message was stored. */
export function nameBlocks(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<string> {
  return blocks.map(({ kind }, index) => {
    const before = blocks.slice(0, index).filter((block) => block.kind === kind);
    return `${kind} ${String(before.length)}`;
  });
}

/** The same for the list before a block of its kind, unless other text ended that list. */
export function readMarkerLengthBefore(blocks: ReadonlyArray<ChatBodyBlock>, index: number) {
  const list = blocks
    .slice(0, index)
    .filter((block) => block.kind === blocks[index]?.kind)
    .flatMap((block) => splitChatText(block.spans, true))
    .findLast((part) => part.kind === "list" || part.inset === 0);
  return list?.kind === "list" ? readMarkerLength(list.items) : undefined;
}
