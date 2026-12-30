import type { WrittenLine, WrittenSpan, WrittenText } from "@airdust/contracts";
import { groupWritten, readPlainText, trimWritten } from "@airdust/shared/writtenText";

import { toUnsentFileUrl } from "./messageFiles.ts";
import { ownEmojiUrl } from "./ownEmoji.ts";
import { isKnownFile } from "./placedPictures.ts";

type Style = Omit<WrittenSpan, "text">;
type LineKind = WrittenLine["kind"];

interface Place {
  readonly kind: LineKind;
  readonly style: Style;
  /** Whether spaces and line ends count in copied text, as in code. */
  readonly keepsSpace: boolean;
}

interface ReadOptions {
  /** Text from elsewhere, where spaces and line ends in the HTML do not count. */
  readonly isPasted?: boolean;
  readonly accountId?: string | undefined;
}

const LINK_RE = /^(?:https?|mailto):/i;
const SKIPPED = new Set(["SCRIPT", "STYLE", "TITLE", "META", "LINK", "TEMPLATE", "HEAD"]);
const BLOCKS = new Set(
  "ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DIV DL DT FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER LI MAIN NAV OL P PRE SECTION TABLE TBODY TR UL".split(
    " ",
  ),
);
const BOLD_TAGS = new Set("B STRONG H1 H2 H3 H4 H5 H6 TH".split(" "));
const ITALIC_TAGS = new Set(["I", "EM"]);

function readBold({ tagName, style }: HTMLElement, outer: Style): boolean {
  const { fontWeight } = style;
  if (fontWeight === "") return BOLD_TAGS.has(tagName) || outer.bold === true;
  return ["bold", "bolder"].includes(fontWeight) || Number(fontWeight) >= 600;
}

function readItalic({ tagName, style }: HTMLElement, outer: Style): boolean {
  if (style.fontStyle === "") return ITALIC_TAGS.has(tagName) || outer.italic === true;
  return style.fontStyle === "italic";
}

function readUnderline({ tagName, style }: HTMLElement, outer: Style): boolean {
  const isUnderlined = tagName === "U" || style.textDecorationLine.includes("underline");
  return isUnderlined || outer.underline === true;
}

/** Reads what an element does to its text. Its own style counts for more than its tag. */
function readStyle(element: HTMLElement, outer: Style): Style {
  const target = element.getAttribute("href")?.trim() ?? "";
  const href = LINK_RE.test(target) ? target : outer.href;
  return {
    ...(readBold(element, outer) && { bold: true }),
    ...(readItalic(element, outer) && { italic: true }),
    ...(readUnderline(element, outer) && { underline: true }),
    ...(href !== undefined && { href }),
  };
}

/** The kind of line an element holds. Numbered lists stay text with their numbers in front. */
function readKind(element: HTMLElement, outer: LineKind): LineKind {
  if (element.tagName === "BLOCKQUOTE") return "quote";
  if (element.tagName !== "LI") return outer;
  return element.closest("ol, ul")?.tagName === "OL" ? "text" : "item";
}

function readKeepsSpace({ tagName, style }: HTMLElement, outer: boolean): boolean {
  const space = `${style.whiteSpace} ${style.getPropertyValue("white-space-collapse")}`;
  if (space.trim() === "") return tagName === "PRE" || outer;
  return /pre|break-spaces/.test(space);
}

function isSameStyle(a: Style, b: Style): boolean {
  return (["bold", "italic", "underline", "href", "mentionId", "emoji", "fileId"] as const).every(
    (key) => a[key] === b[key],
  );
}

/** Collects the lines of a text box or of pasted HTML in reading order. */
class LineReader {
  readonly lines: Array<{ kind: LineKind; spans: Array<WrittenSpan> }> = [];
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

  private current(kind: LineKind) {
    const last = this.lines.at(-1);
    if (this.isOpen && last !== undefined) return last;
    const line = { kind, spans: [] };
    this.lines.push(line);
    this.isOpen = true;
    return line;
  }

  addText(raw: string, place: Place): void {
    if (this.isPasted) this.addPasted(raw, place);
    else {
      const cleaned = raw.replaceAll("\u200b", "");
      this.append(place.kind === "item" ? cleaned : cleaned.replaceAll("\n", " "), place);
    }
  }

  private addPasted(raw: string, place: Place): void {
    const lines = place.keepsSpace ? raw.split(/\r\n?|\n/) : [raw.replaceAll(/[ \t\r\n]+/g, " ")];
    lines.forEach((line, index) => {
      if (index > 0) this.breakLine(place.kind);
      const isIndentation = place.keepsSpace && line.length > 0;
      const isBetweenBlocks = !this.isOpen && line.trim().length === 0 && !isIndentation;
      const isRepeated = !place.keepsSpace && (!this.isOpen || this.endsInSpace);
      if (!isBetweenBlocks) this.append(isRepeated ? line.replace(/^ /, "") : line, place);
      else if (line.includes("\u00a0")) this.current(place.kind);
      if (line.length > 0) this.endsInSpace = !place.keepsSpace && line.endsWith(" ");
    });
  }

  private append(raw: string, { kind, style }: Place): void {
    const text = raw.replaceAll("\u00a0", " ");
    if (text.length === 0) return;
    this.placeNumber();
    const { spans } = this.current(kind);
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
  private addFile(fileId: string, kind: LineKind): void {
    if (this.isPasted && !isKnownFile(fileId)) return;
    this.placeNumber();
    this.endsInSpace = false;
    this.current(kind).spans.push({ text: "", fileId });
  }

  /** Copied text may go to another app, where the emoji does not exist. */
  addPicture({ dataset }: HTMLElement, place: Place): void {
    const { emoji, accountId, fileId } = dataset;
    if (fileId !== undefined) this.addFile(fileId, place.kind);
    if (emoji === undefined) return;
    const text = `:${emoji}:`;
    const isSameAccount = accountId !== undefined && accountId === this.accountId;
    if (this.isPasted && !isSameAccount) {
      this.addText(text, place);
      return;
    }
    this.placeNumber();
    this.endsInSpace = false;
    this.current(place.kind).spans.push({ ...place.style, text, emoji });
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

  breakLine(kind: LineKind): void {
    this.current(kind);
    this.isOpen = false;
  }

  readElement(element: HTMLElement, place: Place): void {
    const { tagName } = element;
    if (SKIPPED.has(tagName)) return;
    if (tagName === "BR") {
      this.breakLine(place.kind);
      return;
    }
    if (element.dataset["mention"] !== undefined) {
      this.addMention(element, place);
      return;
    }
    const isBlock = BLOCKS.has(tagName);
    if (isBlock) this.startLine();
    const kind = readKind(element, place.kind);
    const inner = {
      kind,
      style: readStyle(element, place.style),
      keepsSpace: readKeepsSpace(element, place.keepsSpace),
    };
    if (tagName === "LI") this.readEntry(element, inner);
    else this.readNodes(element, inner);
    if (tagName === "TD" || tagName === "TH") this.addText(" ", inner);
    if (isBlock) this.startLine();
    if (this.isPasted && tagName === "P" && hasSpaceBelow(element)) this.breakLine(kind);
  }

  private readEntry(entry: HTMLElement, place: Place): void {
    this.placeNumber();
    if (place.kind === "text") this.number = { text: `${readNumber(entry)}. `, place };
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

function readNumber(entry: HTMLElement): number {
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

/** Writes a message as the elements a text box holds. The account is where its emoji are from. */
export function renderWritten(written: WrittenText, accountId?: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const renderSpans = (spans: ReadonlyArray<WrittenSpan>) =>
    spans.filter(isFilledSpan).map((span) => renderSpan(span, accountId));
  for (const { kind, lines } of groupWritten(written)) {
    if (kind === "text") {
      fragment.append(...lines.map((spans) => renderLine("div", renderSpans(spans))));
      continue;
    }
    const group = document.createElement(kind === "item" ? "ul" : "blockquote");
    const tagName = kind === "item" ? "li" : "div";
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
