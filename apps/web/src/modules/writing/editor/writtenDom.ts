import type { WrittenLine, WrittenSpan, WrittenText } from "@airdust/contracts";
import { groupWritten, readPlainText, trimWritten } from "@airdust/shared/writing/writtenText";

import { toUnsentFileUrl } from "../../chat/messages/messageFiles.ts";
import { ownEmojiUrl } from "../../emoji/ownEmoji.ts";
import { isKnownFile } from "../../files/placedPictures.ts";
import { LINK_RE, readStyle, type WrittenStyle } from "./writtenStyle.ts";

type LineKind = WrittenLine["kind"];

interface Place {
  readonly kind: LineKind;
  /** What an entry of a numbered list counts as. */
  readonly number?: number | undefined;
  readonly style: WrittenStyle;
  /** Whether spaces and line ends count in copied text, as in code. */
  readonly keepsSpace: boolean;
}

interface ReadOptions {
  /** Text from elsewhere, where spaces and line ends in the HTML do not count. */
  readonly isPasted?: boolean;
  readonly accountId?: string | undefined;
}

const SKIPPED = new Set(["SCRIPT", "STYLE", "TITLE", "META", "LINK", "TEMPLATE", "HEAD"]);
const BLOCKS = new Set(
  "ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DIV DL DT FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER LI MAIN NAV OL P PRE SECTION TABLE TBODY TR UL".split(
    " ",
  ),
);
/** The kind of line an element holds. Pasted numbers stay text, as an entry can have more lines. */
function readKind(
  element: HTMLElement,
  { kind, number }: Place,
  isPasted: boolean,
): Pick<Place, "kind" | "number"> {
  if (element.tagName === "BLOCKQUOTE") return { kind: "quote" };
  if (element.tagName !== "LI") return { kind, number };
  if (element.closest("ol, ul")?.tagName !== "OL") return { kind: "item" };
  return isPasted ? { kind: "text" } : { kind: "number", number: readNumber(element) };
}

function isEntry(kind: LineKind): boolean {
  return kind === "item" || kind === "number";
}

function readKeepsSpace({ tagName, style }: HTMLElement, outer: boolean): boolean {
  const space = `${style.whiteSpace} ${style.getPropertyValue("white-space-collapse")}`;
  if (space.trim() === "") return tagName === "PRE" || outer;
  return /pre|break-spaces/.test(space);
}

function isSameStyle(a: WrittenStyle, b: WrittenStyle): boolean {
  return (["bold", "italic", "underline", "href", "mentionId", "emoji", "fileId"] as const).every(
    (key) => a[key] === b[key],
  );
}

/** Collects the lines of a text box or of pasted HTML in reading order. */
class LineReader {
  readonly lines: Array<{ kind: LineKind; spans: Array<WrittenSpan>; number?: number }> = [];
  private isOpen = false;
  /** Whether pasted text ended in a space, which takes the place of the ones after it. */
  private endsInSpace = false;
  private number: { readonly text: string; readonly place: Place } | undefined;
  private readonly isPasted: boolean;
  private readonly accountId: string | undefined;

  constructor(options: ReadOptions) {
    this.isPasted = options.isPasted === true;
    this.accountId = options.accountId;
  }

  private current({ kind, number }: Place) {
    const last = this.lines.at(-1);
    if (this.isOpen && last !== undefined) return last;
    const line = { kind, spans: [], ...(number !== undefined && { number }) };
    this.lines.push(line);
    this.isOpen = true;
    return line;
  }

  addText(raw: string, place: Place): void {
    if (this.isPasted) this.addPasted(raw, place);
    else {
      const cleaned = raw.replaceAll("\u200b", "");
      this.append(isEntry(place.kind) ? cleaned : cleaned.replaceAll("\n", " "), place);
    }
  }

  private addPasted(raw: string, place: Place): void {
    const lines = place.keepsSpace ? raw.split(/\r\n?|\n/) : [raw.replaceAll(/[ \t\r\n]+/g, " ")];
    lines.forEach((line, index) => {
      if (index > 0) this.breakLine(place);
      const isIndentation = place.keepsSpace && line.length > 0;
      const isBetweenBlocks = !this.isOpen && line.trim().length === 0 && !isIndentation;
      const isRepeated = !place.keepsSpace && (!this.isOpen || this.endsInSpace);
      if (!isBetweenBlocks) this.append(isRepeated ? line.replace(/^ /, "") : line, place);
      else if (line.includes("\u00a0")) this.current(place);
      if (line.length > 0) this.endsInSpace = !place.keepsSpace && line.endsWith(" ");
    });
  }

  private append(raw: string, place: Place): void {
    const { style } = place;
    const text = raw.replaceAll("\u00a0", " ");
    if (text.length === 0) return;
    this.placeNumber();
    const { spans } = this.current(place);
    const last = spans.at(-1);
    if (last !== undefined && isSameStyle(last, style)) {
      spans[spans.length - 1] = { ...last, text: last.text + text };
    } else spans.push({ ...style, text });
  }

  /** Writes the number of an entry once its first words come, which may stand in a block. */
  private placeNumber(): void {
    const { number } = this;
    this.number = undefined;
    if (number !== undefined) this.append(number.text, number.place);
  }

  /** A picture copied before a restart has no file any more. */
  private addFile(fileId: string, place: Place): void {
    if (this.isPasted && !isKnownFile(fileId)) return;
    this.placeNumber();
    this.endsInSpace = false;
    this.current(place).spans.push({ text: "", fileId });
  }

  /** Copied text may go to another app, where the emoji does not exist. */
  addPicture({ dataset }: HTMLElement, place: Place): void {
    const { emoji, accountId, fileId } = dataset;
    if (fileId !== undefined) this.addFile(fileId, place);
    if (emoji === undefined) return;
    const text = `:${emoji}:`;
    const isSameAccount = accountId !== undefined && accountId === this.accountId;
    if (this.isPasted && !isSameAccount) {
      this.addText(text, place);
      return;
    }
    this.placeNumber();
    this.endsInSpace = false;
    this.current(place).spans.push({ ...place.style, text, emoji });
  }

  /** Copied text may go to another conversation, where the person is somebody else or nobody. */
  private addMention({ dataset, textContent }: HTMLElement, place: Place): void {
    const { mention: mentionId } = dataset;
    const text = textContent ?? "";
    if (mentionId === undefined || this.isPasted) this.addText(text, place);
    else this.append(text, { ...place, style: { ...place.style, mentionId } });
  }

  startLine(): void {
    this.isOpen = false;
  }

  breakLine(place: Place): void {
    this.current(place);
    this.isOpen = false;
  }

  readElement(element: HTMLElement, place: Place): void {
    const { tagName } = element;
    if (SKIPPED.has(tagName)) return;
    if (tagName === "BR") {
      this.breakLine(place);
      return;
    }
    if (element.dataset["mention"] !== undefined) {
      this.addMention(element, place);
      return;
    }
    const isBlock = BLOCKS.has(tagName);
    if (isBlock) this.startLine();
    const inner = {
      ...readKind(element, place, this.isPasted),
      style: readStyle(element, place.style),
      keepsSpace: readKeepsSpace(element, place.keepsSpace),
    };
    if (tagName === "LI") this.readEntry(element, inner);
    else this.readNodes(element, inner);
    if (tagName === "TD" || tagName === "TH") this.addText(" ", inner);
    if (isBlock) this.startLine();
    if (this.isPasted && tagName === "P" && hasSpaceBelow(element)) this.breakLine(inner);
  }

  private readEntry(entry: HTMLElement, place: Place): void {
    this.placeNumber();
    if (this.isPasted && place.kind === "text")
      this.number = { text: `${readNumber(entry)}. `, place };
    this.readNodes(entry, place);
    this.placeNumber();
  }

  readNodes(parent: Node, place: Place): void {
    for (const node of parent.childNodes) {
      if (node instanceof Text) this.addText(node.data, place);
      else if (node instanceof HTMLImageElement) this.addPicture(node, place);
      else if (node instanceof HTMLElement) this.readElement(node, place);
    }
  }
}

/** What an entry of a numbered list counts as. */
export function readNumber(entry: HTMLElement): number {
  const entries = [...(entry.parentElement?.children ?? [])].filter(
    ({ tagName }) => tagName === "LI",
  );
  const start = Number.parseInt(entry.parentElement?.getAttribute("start") ?? "", 10);
  return entries.indexOf(entry) + (Number.isNaN(start) ? 1 : start);
}

/** Whether pasted paragraphs stood apart. Those of Word follow each other without a gap. */
function hasSpaceBelow(paragraph: HTMLElement): boolean {
  const isTight = /^0/.test(paragraph.style.marginBottom) || /Mso/.test(paragraph.className);
  return !isTight && paragraph.nextElementSibling !== null;
}

/** Reads what stands in a text box. */
export function readWrittenDom(box: Node, options: ReadOptions = {}): WrittenText {
  const reader = new LineReader(options);
  reader.readNodes(box, { kind: "text", style: {}, keepsSpace: false });
  return reader.lines;
}

/** Reads copied HTML, keeping only the formatting a message can have. */
function readPastedHtml(html: string, accountId?: string): WrittenText {
  return readWrittenDom(new DOMParser().parseFromString(html, "text/html").body, {
    isPasted: true,
    accountId,
  });
}

function wrapIn(tagName: "strong" | "em" | "u", child: Node): Node {
  const element = document.createElement(tagName);
  element.append(child);
  return element;
}

function renderEmoji(name: string, accountId: string | undefined): Node {
  const picture = document.createElement("img");
  picture.dataset["emoji"] = name;
  if (accountId !== undefined) picture.dataset["accountId"] = accountId;
  picture.alt = `:${name}:`;
  picture.title = picture.alt;
  picture.src = ownEmojiUrl(accountId, name);
  return picture;
}

function renderPicture(fileId: string): Node {
  const picture = document.createElement("img");
  picture.dataset["fileId"] = fileId;
  picture.alt = "Picture";
  picture.src = toUnsentFileUrl(fileId);
  return picture;
}

function renderMention(id: string, text: string): Node {
  const name = document.createElement("span");
  name.dataset["mention"] = id;
  name.contentEditable = "false";
  name.append(text);
  return name;
}

function renderSpan(span: WrittenSpan, accountId: string | undefined): Node {
  const { text, bold, italic, underline, href, mentionId, emoji, fileId } = span;
  if (fileId !== undefined) return renderPicture(fileId);
  if (emoji !== undefined) return renderEmoji(emoji, accountId);
  let node: Node =
    mentionId === undefined ? document.createTextNode(text) : renderMention(mentionId, text);
  if (href !== undefined && LINK_RE.test(href)) {
    const link = document.createElement("a");
    link.href = href;
    link.title = href;
    link.append(node);
    node = link;
  }
  if (underline === true) node = wrapIn("u", node);
  if (italic === true) node = wrapIn("em", node);
  return bold === true ? wrapIn("strong", node) : node;
}

function renderLine(tagName: "div" | "li", nodes: ReadonlyArray<Node>): HTMLElement {
  const line = document.createElement(tagName);
  line.append(...(nodes.length > 0 ? nodes : [document.createElement("br")]));
  return line;
}

export function isFilledSpan({ text, fileId }: WrittenSpan): boolean {
  return text.length > 0 || fileId !== undefined;
}

const GROUP_TAGS = { item: "ul", number: "ol", quote: "blockquote" } as const;

/** Writes a message as the elements a text box holds. The account is where its emoji are from. */
export function renderWritten(written: WrittenText, accountId?: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const renderSpans = (spans: ReadonlyArray<WrittenSpan>) =>
    spans.filter(isFilledSpan).map((span) => renderSpan(span, accountId));
  for (const { kind, lines, start = 1 } of groupWritten(written)) {
    if (kind === "text") {
      fragment.append(...lines.map((spans) => renderLine("div", renderSpans(spans))));
      continue;
    }
    const group = document.createElement(GROUP_TAGS[kind]);
    if (start !== 1) group.setAttribute("start", String(start));
    const tagName = isEntry(kind) ? "li" : "div";
    group.append(...lines.map((spans) => renderLine(tagName, renderSpans(spans))));
    fragment.append(group);
  }
  return fragment;
}

/**
 * Writes a message as HTML, to insert where the cursor is. Names can still be typed in then: the
 * browser would put one that is locked behind the line it belongs in.
 */
export function writtenToHtml(written: WrittenText, accountId: string | undefined): string {
  const holder = document.createElement("div");
  const [only] = written;
  if (written.length === 1 && only?.kind === "text") {
    holder.append(...only.spans.map((span) => renderSpan(span, accountId)));
  } else holder.append(renderWritten(written, accountId));
  for (const name of holder.querySelectorAll("[data-mention]")) {
    name.removeAttribute("contenteditable");
  }
  return holder.innerHTML;
}

/**
 * Reads what was copied or dragged, with its formatting when it has any. The empty lines around
 * copied HTML mean nothing, so its plain text tells whether a line end was copied with it.
 */
export function readTransfer(transfer: DataTransfer, accountId?: string): WrittenText {
  const html = transfer.getData("text/html");
  const text = transfer.getData("text/plain");
  const written = html.length > 0 ? trimWritten(readPastedHtml(html, accountId)) : [];
  if (written.length === 0) return text.length === 0 ? [] : readPlainText(text);
  return /[\r\n]$/.test(text) ? [...written, { kind: "text", spans: [] }] : written;
}
