import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

type SpanStyle = Omit<ChatTextSpan, "text">;

interface DraftBlock {
  readonly kind: ChatBodyBlock["kind"];
  readonly spans: Array<ChatTextSpan>;
  /** The provider's id of the message a quote repeats. */
  readonly quotedExternalId?: string | undefined;
}

/** Blank lines, and spaces at the start of a line unless they indent an entry of a list. */
const BLANK_START_RE = /^(?:\s*\n)?(?:[^\S\n]+(?!\s|(?:[•◦▪]|-?\d+\.) ))?/;
/** The same after another block, where four spaces go on with an entry above it. */
const LATER_BLANK_START_RE = /^(?:\s*\n)?(?:(?! {4})[^\S\n]+(?!\s|(?:[•◦▪]|-?\d+\.) ))?/;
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
  "isForMe",
  "personId",
  "href",
] as const;

function hasSameStyle(a: SpanStyle, b: SpanStyle): boolean {
  return STYLE_KEYS.every((key) => a[key] === b[key]);
}

function dropBlankEdge(spans: Array<ChatTextSpan>, edge: "start" | "end", leading: RegExp): void {
  const index = edge === "start" ? 0 : -1;
  for (let span = spans.at(index); span !== undefined; span = spans.at(index)) {
    const text = edge === "start" ? span.text.replace(leading, "") : span.text.trimEnd();
    if (text.length > 0) {
      spans[edge === "start" ? 0 : spans.length - 1] = { ...span, text };
      return;
    }
    if (edge === "start") spans.shift();
    else spans.pop();
  }
}

function trimBlock(block: DraftBlock, index: number): ChatBodyBlock {
  const proseStart = index === 0 ? BLANK_START_RE : LATER_BLANK_START_RE;
  const leading = block.kind === "code" ? /^\n+/ : proseStart;
  const spans = block.spans.map((span) => ({
    ...span,
    text: block.kind === "code" ? span.text : span.text.replace(/\n{3,}/g, "\n\n"),
  }));
  dropBlankEdge(spans, "start", leading);
  dropBlankEdge(spans, "end", leading);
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

  /** Starts a quote that repeats another message, apart from any quote before it. */
  startQuote(quotedExternalId: string): void {
    this.blocks.push({ kind: "quote", spans: [], quotedExternalId });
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

  /** Returns the finished blocks, without blank edges or empty blocks unless those are kept. */
  build(): ReadonlyArray<ChatBodyBlock> {
    if (this.options.keepsEmptyLines === true) return this.blocks.map(endBlock);
    return this.blocks.map(trimBlock).filter((block) => block.spans.length > 0);
  }
}

function blockText(block: ChatBodyBlock): string {
  return block.spans.map((span) => span.text).join("");
}

/** Plain text of a message for previews, without the message it quotes. */
export function chatBodyToText(blocks: ReadonlyArray<ChatBodyBlock>): string {
  const own = blocks.filter((block) => block.kind !== "quote");
  return (own.length > 0 ? own : blocks).map(blockText).join("\n");
}

/** What a message can be found by: its text, what it quotes, and where its links lead. */
export function chatBodyToSearchText(blocks: ReadonlyArray<ChatBodyBlock>): string {
  const links = blocks.flatMap((block) => block.spans.flatMap((span) => span.href ?? []));
  return [...blocks.map(blockText), ...links].join("\n");
}
