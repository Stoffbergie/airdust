import { type DefaultTreeAdapterMap, parseFragment } from "parse5";

import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";
import { isEveryoneMention } from "@airdust/shared/chat/everyoneMention";

import {
  ChatBodyBuilder,
  type ChatBodyOptions,
  chatListContinuation,
  chatListMarker,
} from "../../chat/messages/chatBody.ts";
import { readTeamsEmoji } from "./teamsElements.ts";
import { listTableCells, MAX_DEPTH } from "./teamsTable.ts";

type ChildNode = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

/** The files a message shows in its text, by their address. One can stand in it several times. */
export type PicturesInText = ReadonlyMap<string, Array<string>>;

interface Context {
  readonly kind: ChatBodyBlock["kind"];
  readonly style: Omit<ChatTextSpan, "text">;
  /** Who each mention names, or that it is everyone, by the number it has in the message. */
  readonly people: ReadonlyMap<string, string>;
  readonly pictures: PicturesInText;
  /** How many lists it is in, inside the same quote. */
  readonly listDepth: number;
}

const MENTION_TYPE = "http://schema.skype.com/Mention";
const REPLY_TYPE = "http://schema.skype.com/Reply";
const NO_PICTURES: PicturesInText = new Map();
const MESSAGE_ID = /^\d{10,}$/;
const EMOJI_TYPE = "http://schema.skype.com/Emoji";
const SKIPPED_TAGS = new Set(["script", "style", "title", "attachment"]);
const LINE_TAGS = new Set(
  "p div li ul ol h1 h2 h3 h4 h5 h6 tr table caption blockquote pre codeblock".split(" "),
);
const STYLE_BY_TAG: Readonly<Record<string, Context["style"]>> = {
  b: { bold: true },
  strong: { bold: true },
  th: { bold: true },
  h1: { bold: true, heading: 1 },
  h2: { bold: true, heading: 2 },
  h3: { bold: true, heading: 3 },
  h4: { bold: true },
  h5: { bold: true },
  h6: { bold: true },
  i: { italic: true },
  em: { italic: true },
  u: { underline: true },
  s: { strike: true },
  strike: { strike: true },
  del: { strike: true },
  code: { code: true },
};

function readAttribute(element: Element, name: string): string {
  return element.attrs.find((attribute) => attribute.name === name)?.value ?? "";
}

function readSafeLink(element: Element): string | undefined {
  const href = readAttribute(element, "href").trim();
  return /^(?:https?|mailto):/i.test(href) ? href : undefined;
}

function resolveContext(element: Element, outer: Context): Context {
  if (["pre", "codeblock"].includes(element.tagName)) {
    return { ...outer, kind: "code", style: {} };
  }
  if (outer.kind === "code") return outer;
  const { people, pictures } = outer;
  const isQuote = element.tagName === "blockquote";
  const kind = isQuote ? "quote" : outer.kind;
  const isList = ["ul", "ol"].includes(element.tagName);
  const listDepth = (isQuote ? 0 : outer.listDepth) + (isList ? 1 : 0);
  if (element.tagName === "a") {
    const style = { ...outer.style, href: readSafeLink(element) };
    return { people, pictures, kind, listDepth, style };
  }
  if (readAttribute(element, "itemtype") === MENTION_TYPE) {
    const id = people.get(readAttribute(element, "itemid"))?.toLowerCase();
    const named = isEveryoneMention(id) ? { everyoneId: id } : { personId: id };
    const style = { ...outer.style, mention: true, ...named };
    return { people, pictures, kind, listDepth, style };
  }
  const style = { ...outer.style, ...STYLE_BY_TAG[element.tagName] };
  return { people, pictures, kind, listDepth, style };
}

function startLine(body: ChatBodyBuilder, kind: Context["kind"]): void {
  if (!body.isAtLineStart(kind)) body.append(kind, "\n");
}

function readCodeLanguage(element: Element): string | undefined {
  const inner = element.childNodes.find((node) => node.nodeName === "code");
  const classes = [element, inner].map((node) =>
    node !== undefined && "attrs" in node ? readAttribute(node, "class") : "",
  );
  const named = /(?:^|\s)language-(\S+)/.exec(classes.join(" "))?.[1];
  return named ?? (element.tagName === "codeblock" ? classes[0] || undefined : undefined);
}

/** Notes which message a quote repeats, when Teams says so, and what code is written in. */
function startOwnBlock(body: ChatBodyBuilder, element: Element, outer: Context): void {
  if (outer.kind === "code") return;
  if (["pre", "codeblock"].includes(element.tagName)) body.startCode(readCodeLanguage(element));
  if (element.tagName !== "blockquote") return;
  if (readAttribute(element, "itemtype") !== REPLY_TYPE) {
    if (outer.kind !== "quote") body.startTypedQuote();
    return;
  }
  const messageId = readAttribute(element, "itemid");
  if (MESSAGE_ID.test(messageId)) body.startQuote(messageId);
}

function readListNumber(element: Element): number | undefined {
  const parent = element.parentNode;
  if (parent === null || !("tagName" in parent) || parent.tagName !== "ol") return undefined;
  const items = parent.childNodes.filter((node) => node.nodeName === "li");
  const start = Number.parseInt(readAttribute(parent, "start"), 10);
  return (Number.isNaN(start) ? 1 : start) + items.indexOf(element);
}

/** Splits off the paragraph at the start of a list item, so its text stays next to the marker. */
function splitListItem(element: Element): ReadonlyArray<ReadonlyArray<ChildNode>> {
  if (element.tagName !== "li") return [element.childNodes];
  const isBlank = (node: ChildNode) => "value" in node && node.value.trim().length === 0;
  const start = element.childNodes.findIndex((node) => !isBlank(node));
  const [first, ...rest] = element.childNodes.slice(Math.max(start, 0));
  if (first === undefined || !["p", "div"].includes(first.nodeName)) return [element.childNodes];
  return "childNodes" in first ? [first.childNodes, rest] : [element.childNodes];
}

/** Sets a further line of a list item in under its marker. */
function setInLine(body: ChatBodyBuilder, { kind, listDepth }: Context): void {
  if (kind === "code" || listDepth === 0 || !body.isAtLineStart(kind)) return;
  body.append(kind, chatListContinuation(listDepth - 1));
}

function appendText(body: ChatBodyBuilder, raw: string, context: Context): void {
  if (context.kind === "code") {
    body.append("code", raw);
    return;
  }
  const collapsed = raw.replace(/[ \t\r\n]+/g, " ");
  const startsLine = body.isAtLineStart(context.kind);
  const text = startsLine ? collapsed.replace(/^ /, "") : collapsed;
  if (text.length > 0) setInLine(body, context);
  body.append(context.kind, text.replaceAll("\u00a0", " "), context.style);
}

/** Adds a table as one, and returns whether it is one. */
function appendTable(
  body: ChatBodyBuilder,
  table: Element,
  context: Context,
  depth: number,
): boolean {
  const rows = context.kind === "text" ? listTableCells(table) : undefined;
  if (rows === undefined) return false;
  const readCell = (cell: Element | undefined) => {
    const cellBody = new ChatBodyBuilder();
    if (cell !== undefined) {
      const cellContext = {
        ...resolveContext(cell, context),
        listDepth: 0,
        pictures: NO_PICTURES,
      };
      appendNodes(cellBody, cell.childNodes, cellContext, depth + 1);
    }
    return cellBody.build();
  };
  for (const caption of table.childNodes.filter((node) => node.nodeName === "caption")) {
    appendNodes(body, [caption], context, depth + 1);
  }
  const hasHeader = rows[0]?.every((cell) => cell === undefined || cell.tagName === "th");
  body.appendTable(
    rows.map((cells) => cells.map(readCell)),
    hasHeader,
  );
  return true;
}

/** Adds an element that stands on its own, and returns whether it is one. */
function appendWhole(
  body: ChatBodyBuilder,
  element: Element,
  outer: Context,
  depth: number,
): boolean {
  switch (element.tagName) {
    case "br":
      body.append(outer.kind, "\n", outer.kind === "code" ? {} : outer.style);
      return true;
    case "img": {
      const isDrawing = readAttribute(element, "itemtype") === EMOJI_TYPE;
      const emoji = isDrawing ? readAttribute(element, "alt") : readTeamsEmoji(element);
      if (emoji === undefined) {
        const pictureId = outer.pictures.get(readAttribute(element, "src"))?.shift();
        if (pictureId !== undefined && outer.kind === "text") body.appendPicture(pictureId);
        return true;
      }
      setInLine(body, outer);
      body.append(outer.kind, emoji, outer.style);
      return true;
    }
    case "table":
      return appendTable(body, element, outer, depth);
    default:
      return SKIPPED_TAGS.has(element.tagName);
  }
}

function appendElement(
  body: ChatBodyBuilder,
  element: Element,
  outer: Context,
  depth: number,
): void {
  if (appendWhole(body, element, outer, depth)) return;
  const context = resolveContext(element, outer);
  startOwnBlock(body, element, outer);
  const ownsLine = LINE_TAGS.has(element.tagName);
  if (ownsLine) startLine(body, context.kind);
  if (element.tagName === "li") {
    const depth = Math.max(context.listDepth - 1, 0);
    body.append(context.kind, chatListMarker(depth, readListNumber(element)));
  }
  if (element.tagName === "td" && !body.isAtLineStart(context.kind)) body.append(context.kind, " ");
  const isQuoteAuthor = readAttribute(element, "itemprop") === "mri";
  for (const nodes of splitListItem(element)) {
    appendNodes(body, nodes, context, depth + 1);
    if (ownsLine || isQuoteAuthor) startLine(body, context.kind);
  }
}

function appendNodes(
  body: ChatBodyBuilder,
  nodes: ReadonlyArray<ChildNode>,
  context: Context,
  depth = 0,
): void {
  if (depth > MAX_DEPTH) {
    body.append(context.kind, "…");
    return;
  }
  for (const node of nodes) {
    if ("tagName" in node) appendElement(body, node, context, depth);
    else if ("value" in node) appendText(body, node.value, context);
  }
}

/** Reads Teams message HTML into styled blocks, with its pictures in place when those are given. */
export function parseTeamsHtml(
  html: string,
  people: ReadonlyMap<string, string>,
  options: ChatBodyOptions & { readonly pictures?: PicturesInText | undefined } = {},
): ReadonlyArray<ChatBodyBlock> {
  const body = new ChatBodyBuilder(options);
  appendNodes(body, parseFragment(html).childNodes, {
    kind: "text",
    style: {},
    people,
    pictures: options.pictures ?? NO_PICTURES,
    listDepth: 0,
  });
  return body.build();
}
