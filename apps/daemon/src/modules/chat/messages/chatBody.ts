import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import type { StoredChatBlock } from "../store/messages/chatQuotes.ts";

type SpanStyle = Omit<ChatTextSpan, "text">;

interface DraftBlock {
  readonly kind: ChatBodyBlock["kind"];
  readonly spans: Array<ChatTextSpan>;
  readonly hasHeader?: boolean | undefined;
  /** The provider's id of the message a quote repeats. */
  readonly quotedExternalId?: string | undefined;
  readonly passedOnFrom?: StoredChatBlock["passedOnFrom"];
  readonly language?: string | undefined;
  readonly pictureIds?: ReadonlyArray<string> | undefined;
}

type TableCell = ReadonlyArray<ChatBodyBlock>;

/** Blank lines, and spaces at the start of a line unless they indent an entry of a list. */
const BLANK_START_RE = /^(?:\s*\n)?(?:[^\S\n]+(?!\s|(?:[•◦▪]|-?\d+\.) ))?/;
/** The same after another block, where four spaces go on with an entry above it. */
const LATER_BLANK_START_RE = /^(?:\s*\n)?(?:(?! {4})[^\S\n]+(?!\s|(?:[•◦▪]|-?\d+\.) ))?/;
/** Stands between the lines of one cell of a table. */
export const CELL_LINE_BREAK = "\u2028";
const BLANK_END_RE = /\s+$/;
/** The same before a table, which may be all there is in an entry of a list. */
const BLANK_END_BEFORE_TABLE_RE = /(?<!(?:^|\n) *(?:[•◦▪]|-?\d+\.))\s+$/;
const BULLETS = ["•", "◦", "▪"];
const LIST_INDENT = "    ";
const STYLE_KEYS = [
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "heading",
  "mention",
  "groupId",
  "everyoneId",
  "isForMe",
  "personId",
  "href",
] as const;

function hasSameStyle(a: SpanStyle, b: SpanStyle): boolean {
  return STYLE_KEYS.every((key) => a[key] === b[key]);
}

function dropBlankEdge(spans: Array<ChatTextSpan>, edge: "start" | "end", blank: RegExp): void {
  const index = edge === "start" ? 0 : -1;
  for (let span = spans.at(index); span !== undefined; span = spans.at(index)) {
    const text = span.text.replace(blank, "");
    if (text.length > 0) {
      spans[edge === "start" ? 0 : spans.length - 1] = { ...span, text };
      return;
    }
    if (edge === "start") spans.shift();
    else spans.pop();
  }
}

function trimBlock(
  block: DraftBlock,
  index: number,
  blocks: ReadonlyArray<DraftBlock>,
): ChatBodyBlock {
  const proseStart = index === 0 ? BLANK_START_RE : LATER_BLANK_START_RE;
  if (block.kind === "table") return block;
  const leading = block.kind === "code" ? /^\n+/ : proseStart;
  const spans = block.spans.map((span) => ({
    ...span,
    text: block.kind === "code" ? span.text : span.text.replace(/\n{3,}/g, "\n\n"),
  }));
  dropBlankEdge(spans, "start", leading);
  const isBeforeTable = blocks[index + 1]?.kind === "table";
  dropBlankEdge(spans, "end", isBeforeTable ? BLANK_END_BEFORE_TABLE_RE : BLANK_END_RE);
  return { ...block, spans };
}

/** What to do with empty lines at the edges, and with several in a row. */
export interface ChatBodyOptions {
  /** Keeps all of them, for a text that is edited and has to come out the same. */
  readonly keepsEmptyLines?: boolean | undefined;
}

/** Every line ends with a line break, so the last one starts nothing. */
function endBlock({ kind, spans }: DraftBlock): ChatBodyBlock {
  return {
    kind,
    spans: spans
      .map((span, index) =>
        index === spans.length - 1 ? { ...span, text: span.text.replace(/\n$/, "") } : span,
      )
      .filter(({ text }) => text.length > 0),
  };
}

/** What stands in front of a list entry, which has a number unless it is a bullet. */
export function chatListMarker(depth: number, number?: number): string {
  const sign = number === undefined ? BULLETS[depth % BULLETS.length] : `${String(number)}.`;
  return `${LIST_INDENT.repeat(depth)}${sign ?? ""} `;
}

/** What stands in front of the further lines of a list entry. */
export function chatListContinuation(depth: number): string {
  return LIST_INDENT.repeat(depth + 1);
}

/** Collects styled text in reading order into the blocks a chat message is shown as. */
export class ChatBodyBuilder {
  private readonly blocks: Array<DraftBlock> = [];
  private readonly options: ChatBodyOptions;

  constructor(options: ChatBodyOptions = {}) {
    this.options = options;
  }

  /** Adds text to the current block, starting a new one when the kind changes. */
  append(kind: ChatBodyBlock["kind"], text: string, style: SpanStyle = {}): void {
    if (text.length === 0) return;
    let block = this.blocks.at(-1);
    if (block === undefined || block.kind !== kind) {
      block = { kind, spans: [] };
      this.blocks.push(block);
    }
    const last = block.spans.at(-1);
    if (last !== undefined && hasSameStyle(last, style)) {
      block.spans[block.spans.length - 1] = { ...last, text: last.text + text };
      return;
    }
    block.spans.push({ ...style, text });
  }

  /** Puts a picture between the words, beside the one right before it. */
  appendPicture(pictureId: string): void {
    const before = this.blocks.at(-1)?.pictureIds;
    if (before !== undefined) this.blocks.pop();
    this.blocks.push({ kind: "pictures", spans: [], pictureIds: [...(before ?? []), pictureId] });
  }

  /** Starts a quote, apart from any before it. It may lead to the message it repeats. */
  startQuote(quotedExternalId?: string): void {
    this.blocks.push({ kind: "quote", spans: [], quotedExternalId });
  }

  /** Keeps a quote the writer typed apart from the message quoted right before it. */
  startTypedQuote(): void {
    if (this.blocks.at(-1)?.quotedExternalId !== undefined) this.startQuote();
  }

  /** Starts a quote of a message somebody passed on, with where that is as far as it is known. */
  startPassedOn(
    quotedExternalId: string | undefined,
    passedOnFrom: NonNullable<StoredChatBlock["passedOnFrom"]>,
  ): void {
    this.blocks.push({ kind: "quote", spans: [], quotedExternalId, passedOnFrom });
  }

  /** Starts a code block. Code in no language in particular goes on with such code before it. */
  startCode(language?: string): void {
    const last = this.blocks.at(-1);
    const isSame = last?.kind === "code" && last.language === undefined && language === undefined;
    if (!isSame) this.blocks.push({ kind: "code", spans: [], language });
  }

  /** Adds a table, given as the blocks in each cell of each row. */
  appendTable(rows: ReadonlyArray<ReadonlyArray<TableCell>>, hasHeader = false): void {
    this.blocks.push({ kind: "table", spans: [], hasHeader: hasHeader || undefined });
    rows.forEach((cells, row) => {
      if (row > 0) this.append("table", "\n");
      cells.forEach((cell, column) => {
        if (column > 0) this.append("table", "\t");
        this.appendCell(cell, hasHeader && row === 0 ? { bold: true } : {});
      });
    });
  }

  private appendCell(cell: TableCell, look: SpanStyle): void {
    cell.forEach((block, index) => {
      if (index > 0) this.append("table", CELL_LINE_BREAK);
      const isCode = block.kind === "code";
      for (const { text, ...style } of block.spans) {
        const line = text.replaceAll("\t", isCode ? LIST_INDENT : " ");
        const words = line.replaceAll("\n", CELL_LINE_BREAK);
        this.append("table", words, { ...style, ...look, ...(isCode && { code: true }) });
      }
    });
  }

  /** Adds a block that was read elsewhere. Prose goes on with the prose before it. */
  appendBlock(block: ChatBodyBlock): void {
    if (block.kind === "table" || block.kind === "quote") {
      this.blocks.push({ ...block, spans: [...block.spans] });
      return;
    }
    if (block.kind === "code") this.startCode(block.language);
    if (!this.isAtLineStart(block.kind)) this.append(block.kind, "\n");
    for (const { text, ...style } of block.spans) this.append(block.kind, text, style);
  }

  /** Adds blocks that were read elsewhere as part of a quote, where a row of a table is a line. */
  appendQuoted(blocks: ReadonlyArray<ChatBodyBlock>): void {
    for (const { kind, spans } of blocks) {
      for (const { text, ...style } of spans) {
        const lines = text.replaceAll("\t", " · ").replaceAll(CELL_LINE_BREAK, " ");
        const look = kind === "code" ? { ...style, code: true } : style;
        this.append("quote", kind === "table" ? lines : text, look);
      }
      this.append("quote", "\n");
    }
  }

  /** Reports whether the next text of this kind starts on a fresh line. */
  isAtLineStart(kind: ChatBodyBlock["kind"]): boolean {
    const block = this.blocks.at(-1);
    return (
      block === undefined ||
      block.kind !== kind ||
      block.spans.at(-1)?.text.endsWith("\n") !== false
    );
  }

  /**
   * Returns the finished blocks, without blank edges or empty blocks unless those are kept.
   * Pictures behind the last words are left out, as every file without a place is shown there.
   */
  build(): ReadonlyArray<ChatBodyBlock> {
    if (this.options.keepsEmptyLines === true) return this.blocks.map(endBlock);
    const hasWords = ({ spans }: ChatBodyBlock) => spans.some(({ text }) => text.trim().length > 0);
    const blocks = this.blocks
      .map(trimBlock)
      .filter((block) => block.kind === "pictures" || hasWords(block));
    return blocks.slice(0, blocks.findLastIndex(hasWords) + 1);
  }
}

function blockText(block: ChatBodyBlock): string {
  const text = block.spans.map((span) => span.text).join("");
  return block.kind === "table" ? text.replaceAll(CELL_LINE_BREAK, " ") : text;
}

/** Plain text of a message for previews, without the message it quotes. */
export function chatBodyToText(blocks: ReadonlyArray<ChatBodyBlock>): string {
  const texts = blocks.filter(({ kind }) => kind !== "pictures");
  const own = texts.filter(({ kind }) => kind !== "quote");
  return (own.length > 0 ? own : texts).map(blockText).join("\n");
}

/** Where the links of a message lead. */
export function listChatLinks(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<string> {
  return blocks.flatMap((block) => block.spans.flatMap((span) => span.href ?? []));
}

/** What a message can be found by: its text, what it quotes, and where its links lead. */
export function chatBodyToSearchText(blocks: ReadonlyArray<ChatBodyBlock>): string {
  const words = blocks.filter(({ kind }) => kind !== "pictures").map(blockText);
  return [...words, ...listChatLinks(blocks)].join("\n");
}
