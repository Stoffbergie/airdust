import { type DefaultTreeAdapterMap, parseFragment, serializeOuter } from "parse5";

import { refuseLossyEdit } from "../chatEditRefusal.ts";
import { isTeamsEmoji, isTeamsMedia, TEAMS_MENTION_TYPE } from "./teamsElements.ts";

type ChildNode = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

const BLANK_TAGS = new Set(["p", "div", "span", "br"]);

function isBlank(node: ChildNode): boolean {
  if ("value" in node) return node.value.trim().length === 0;
  if (!("tagName" in node)) return true;
  return BLANK_TAGS.has(node.tagName) && node.childNodes.every(isBlank);
}

/** Looks inside of a box around the whole message. */
function listTopNodes(nodes: ReadonlyArray<ChildNode>): ReadonlyArray<ChildNode> {
  const filled = nodes.filter((node) => !isBlank(node));
  const [only] = filled;
  const isBoxed = filled.length === 1 && only !== undefined && only.nodeName === "div";
  return isBoxed && "childNodes" in only ? listTopNodes(only.childNodes) : nodes;
}

function countQuoteNodes(nodes: ReadonlyArray<ChildNode>): number {
  const end = nodes.findIndex((node) => node.nodeName !== "blockquote" && !isBlank(node));
  const start = end === -1 ? nodes : nodes.slice(0, end);
  return start.findLastIndex((node) => node.nodeName === "blockquote") + 1;
}

function listMedia(nodes: ReadonlyArray<ChildNode>): ReadonlyArray<Element> {
  return nodes.flatMap((node) => {
    if (!("tagName" in node) || isTeamsEmoji(node)) return [];
    return isTeamsMedia(node) ? [node] : listMedia(node.childNodes);
  });
}

function toHtml(nodes: ReadonlyArray<ChildNode>): string {
  return nodes.map((node) => serializeOuter(node)).join("");
}

/**
 * Splits off what an edited message keeps as Teams wrote it: the messages it answers, which come
 * first, and its pictures, videos and voice messages, which come last.
 */
export function splitKeptParts(html: string): { readonly quote: string; readonly media: string } {
  const nodes = listTopNodes(parseFragment(html).childNodes);
  const quoteCount = countQuoteNodes(nodes);
  const quote = toHtml(nodes.slice(0, quoteCount));
  if (quote.includes(TEAMS_MENTION_TYPE)) throw refuseLossyEdit("Teams");
  return { quote, media: toHtml(listMedia(nodes.slice(quoteCount))) };
}
