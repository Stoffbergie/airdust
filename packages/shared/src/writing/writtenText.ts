import type { ChatBodyBlock, ChatTextSpan, WrittenSpan, WrittenText } from "@airdust/contracts";

import { isEveryoneMention } from "../chat/everyoneMention.ts";
import { splitWebLinks } from "../links/webLinks.ts";

type LineKind = WrittenText[number]["kind"];

const MARKERS = { text: "", item: "- ", quote: "> " } as const;

/** Consecutive lines of the same kind: some prose, one list or one quote. A list counts on. */
export interface WrittenRun {
  readonly kind: LineKind;
  readonly lines: ReadonlyArray<ReadonlyArray<WrittenSpan>>;
  /** What the first entry of a numbered list counts as. */
  readonly start?: number | undefined;
}

/** What stands in front of a line in plain text, with the signs an app has for other lines. */
export function markLine(
  { kind, number = 1 }: WrittenText[number],
  signs: Record<Exclude<LineKind, "number">, string>,
): string {
  return kind === "number" ? `${String(number)}. ` : signs[kind];
}

/** Reads text as it is, so that a typed `*` or `-` stays one. */
export function readPlainText(text: string): WrittenText {
  return text.split(/\r\n?|\n/).map((line) => ({
    kind: "text",
    spans: line.length === 0 ? [] : [{ text: line }],
  }));
}

export function isStyledSpan(span: WrittenSpan): boolean {
  const { text: _text, emoji: _emoji, ...style } = span;
  return Object.values(style).some((value) => value !== undefined && value !== false);
}

/** Whether plain text says everything there is in it. */
export function isPlainWritten(written: WrittenText): boolean {
  return written.every(({ kind, spans }) => kind === "text" && !spans.some(isStyledSpan));
}

/** Where a link or a mention leads. The id of a person in a chat is no address. */
function addressOf(span: WrittenSpan | undefined): string | undefined {
  const { href, mentionId } = span ?? {};
  return mentionId?.includes("@") === true ? mentionId : href?.replace(/^mailto:/i, "");
}

/** Shows the address behind each link once, unless its words are the address already. */
function toWordsWithAddresses(spans: ReadonlyArray<WrittenSpan>): string {
  let words = "";
  let linkStart = 0;
  spans.forEach((span, index) => {
    const address = addressOf(span);
    if (address !== addressOf(spans[index - 1])) linkStart = words.length;
    words += span.text;
    const isLinkEnd = address !== undefined && address !== addressOf(spans[index + 1]);
    if (isLinkEnd && words.slice(linkStart).trim() !== address) words += ` <${address}>`;
  });
  return words;
}

/** The words of a message, with the addresses of its links when nothing else carries those. */
export function toPlainText(
  written: WrittenText,
  options: { readonly withAddresses?: boolean } = {},
): string {
  return written
    .map((line) => {
      const { spans } = line;
      const words =
        options.withAddresses === true
          ? toWordsWithAddresses(spans)
          : spans.map(({ text }) => text).join("");
      return `${markLine(line, MARKERS)}${words}`;
    })
    .join("\n");
}

function isBlankLine({ spans }: WrittenText[number]): boolean {
  return spans.every(({ text, fileId }) => text.trim().length === 0 && fileId === undefined);
}

/** Leaves out empty lines before and after a message. */
export function trimWritten(written: WrittenText): WrittenText {
  const start = written.findIndex((line) => !isBlankLine(line));
  if (start === -1) return [];
  return written.slice(start, written.findLastIndex((line) => !isBlankLine(line)) + 1);
}

/** Some words of a message and the pictures right behind them. Either can be missing. */
export interface WrittenPart {
  readonly written: WrittenText;
  readonly fileIds: ReadonlyArray<string>;
}

/** Lists the pictures that stand in a text, by the id of their file. */
export function listPictureIds(written: WrittenText): ReadonlyArray<string> {
  return written.flatMap(({ spans }) => spans.flatMap(({ fileId }) => fileId ?? []));
}

/** Splits a message where words follow a picture. One without pictures is a single part. */
export function splitAtPictures(written: WrittenText): ReadonlyArray<WrittenPart> {
  let last = { written: [] as Array<WrittenText[number]>, fileIds: [] as Array<string> };
  const parts = [last];
  for (const { spans, ...place } of written) {
    const groups = groupNeighbours(spans, ({ fileId }) => fileId !== undefined);
    for (const group of groups.length === 0 ? [spans] : groups) {
      const fileIds = group.flatMap(({ fileId }) => fileId ?? []);
      const line = { ...place, spans: group };
      if (fileIds.length > 0) {
        last.fileIds.push(...fileIds);
      } else if (last.fileIds.length > 0 && !isBlankLine(line)) {
        last = { written: [line], fileIds: [] };
        parts.push(last);
      } else {
        last.written.push(line);
      }
    }
  }
  return parts.map((part) => ({ ...part, written: trimWritten(part.written) }));
}

/** Puts one message below another, with an empty line between them. */
export function joinWritten(parts: ReadonlyArray<WrittenText>): WrittenText {
  return parts.flatMap((part, index) =>
    index === 0 ? part : [{ kind: "text" as const, spans: [] }, ...part],
  );
}

export function groupWritten(written: WrittenText): ReadonlyArray<WrittenRun> {
  const runs: Array<{
    kind: LineKind;
    lines: Array<ReadonlyArray<WrittenSpan>>;
    start?: number | undefined;
  }> = [];
  for (const { kind, spans, number } of written) {
    const last = runs.at(-1);
    const isNext =
      number === undefined || number === (last?.start ?? 1) + (last?.lines.length ?? 0);
    if (last?.kind === kind && isNext) last.lines.push(spans);
    else runs.push({ kind, lines: [spans], start: number });
  }
  return runs;
}

/** Finds addresses in the joined text, since formatting may change halfway through one. */
function linkRun(run: ReadonlyArray<WrittenSpan>): ReadonlyArray<WrittenSpan> {
  const pieces = splitWebLinks(run.map(({ text }) => text).join(""));
  let start = 0;
  return run.flatMap((span) => {
    const end = start + span.text.length;
    const parts = pieces.map((piece) => ({
      ...span,
      ...(piece.href !== undefined && { href: piece.href }),
      text: piece.text.slice(Math.max(0, start - piece.start), Math.max(0, end - piece.start)),
    }));
    start = end;
    return parts.filter(({ text }) => text.length > 0);
  });
}

function linkLine(spans: ReadonlyArray<WrittenSpan>): ReadonlyArray<WrittenSpan> {
  const linked: Array<ReadonlyArray<WrittenSpan>> = [];
  let run: Array<WrittenSpan> = [];
  for (const span of spans) {
    const { href, mentionId, emoji, fileId } = span;
    if ([href, mentionId, emoji, fileId].every((value) => value === undefined)) {
      run.push(span);
      continue;
    }
    linked.push(linkRun(run), [span]);
    run = [];
  }
  return [...linked, linkRun(run)].flat();
}

/** Makes typed web addresses links, for apps that only do so in their own text box. */
export function linkAddresses(written: WrittenText): WrittenText {
  return written.map((line) => ({ ...line, spans: linkLine(line.spans) }));
}

/** Joins a mention whose formatting changes halfway, since it names one person once. */
export function joinMentions(written: WrittenText): WrittenText {
  return written.map((line) => {
    const spans: Array<WrittenSpan> = [];
    for (const span of line.spans) {
      const last = spans.at(-1);
      if (last?.mentionId !== undefined && last.mentionId === span.mentionId) {
        spans[spans.length - 1] = { ...last, text: last.text + span.text };
      } else spans.push(span);
    }
    return { ...line, spans };
  });
}

/** Puts a sign around words. It only sticks to words, so spaces at the edges stay outside it. */
export function markWords(text: string, sign: string): string {
  const words = text.trim();
  if (words.length === 0) return text;
  return text.replace(words, () => `${sign}${words}${sign}`);
}

/** Slack's ids of groups start with an S, and those of people do not. */
const GROUP_ID_RE = /^s[a-z0-9]+$/;

function toChatSpan({ mentionId, emoji: _emoji, ...span }: WrittenSpan): ChatTextSpan {
  if (mentionId === undefined) return span;
  if (isEveryoneMention(mentionId)) return { ...span, mention: true };
  const id = mentionId.toLowerCase();
  const named = GROUP_ID_RE.test(id) ? { groupId: id } : { personId: id };
  return { ...span, mention: true, ...named };
}

function toTextBlocks(written: WrittenText): ReadonlyArray<ChatBodyBlock> {
  const blocks: Array<{ kind: "text" | "quote"; spans: Array<ChatTextSpan> }> = [];
  for (const line of linkAddresses(joinMentions(written))) {
    const { kind, spans } = line;
    const blockKind = kind === "quote" ? "quote" : "text";
    const marker = markLine(line, { text: "", item: "• ", quote: "" });
    const own = [...(marker === "" ? [] : [{ text: marker }]), ...spans.map(toChatSpan)];
    const last = blocks.at(-1);
    if (last?.kind === blockKind) last.spans.push({ text: "\n" }, ...own);
    else blocks.push({ kind: blockKind, spans: own });
  }
  return blocks;
}

/**
 * The message the way a conversation shows it, for as long as Teams or Slack does not have it. The
 * pictures behind the last words are left out, as every file without a place is shown there.
 */
export function toChatBlocks(written: WrittenText): ReadonlyArray<ChatBodyBlock> {
  const parts = splitAtPictures(written);
  return parts.flatMap(({ written: words, fileIds }, index) => {
    const blocks = toTextBlocks(words);
    if (fileIds.length === 0 || index === parts.length - 1) return blocks;
    return [...blocks, { kind: "pictures" as const, spans: [], pictureIds: fileIds }];
  });
}

/** Puts neighbours that are the same in one respect together, and keeps the order. */
export function groupNeighbours<Item>(
  items: ReadonlyArray<Item>,
  read: (item: Item) => unknown,
): ReadonlyArray<ReadonlyArray<Item>> {
  const groups: Array<Array<Item>> = [];
  let last: unknown;
  for (const item of items) {
    const group = groups.at(-1);
    if (group !== undefined && last === read(item)) group.push(item);
    else groups.push([item]);
    last = read(item);
  }
  return groups;
}
