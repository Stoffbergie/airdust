import { type DefaultTreeAdapterMap, parse, serialize } from "parse5";

import { contentIdKey } from "../../../formats/mimeDecoding.ts";
import { unwrapWrappedUrl } from "./linkUnwrap.ts";

type Node = DefaultTreeAdapterMap["node"];
type ChildNode = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];
type TextNode = DefaultTreeAdapterMap["textNode"];
type Attribute = Element["attrs"][number];

const HTML_NS = "http://www.w3.org/1999/xhtml";
const ALLOWED_TAGS = new Set([
  "a",
  "abbr",
  "address",
  "b",
  "bdi",
  "bdo",
  "big",
  "blockquote",
  "br",
  "caption",
  "center",
  "cite",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "dfn",
  "div",
  "dl",
  "dt",
  "em",
  "font",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "pre",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strike",
  "strong",
  "style",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "tt",
  "u",
  "ul",
  "wbr",
]);
/** Wrappers shown as a plain block, so what styles or hides them still does. */
const BLOCK_WRAPPER = /^(?:article|aside|figure|footer|form|header|main|nav|section)$/;
const DROP_SUBTREE_TAGS = new Set([
  "script",
  "noscript",
  "iframe",
  "object",
  "embed",
  "input",
  "select",
  "textarea",
  "option",
  "title",
  "svg",
  "math",
]);
const SHARED_ATTRS = new Set([
  "style",
  "class",
  "id",
  "align",
  "valign",
  "dir",
  "lang",
  "title",
  "width",
  "height",
  "bgcolor",
  "color",
  "border",
  "cellpadding",
  "cellspacing",
  "colspan",
  "rowspan",
  "nowrap",
]);
const TAG_ATTRS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["a", new Set(["href", "name", "target"])],
  ["blockquote", new Set(["type"])],
  ["img", new Set(["src", "alt"])],
  ["font", new Set(["face", "size"])],
  ["ol", new Set(["start", "type"])],
  ["li", new Set(["value"])],
  ["table", new Set(["background"])],
  ["td", new Set(["background"])],
  ["th", new Set(["background"])],
]);
const LINK_SCHEMES = new Set(["http", "https", "mailto", "tel"]);
const REMOTE_URL = /^(?:https?:)?\/\//i;
const HTTP_PORT = /^(http:\/\/[^/?#]*):80(?![^/?#])/i;
const MAX_DEPTH = 400;
/** Matches an unclosed address up to the end as well, so no text is ever gone over twice. */
const CSS_URL = /url\(\s*(?:"([^"\n]*)|'([^'\n]*)|([^)"']*))[^)]*\)?/gi;
const CSS_ESCAPES = /\\[0-9a-f]{1,6}\s?|\\./gi;

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function isTextNode(node: Node): node is TextNode {
  return node.nodeName === "#text" && "value" in node;
}

function normalizeUrl(raw: string): string {
  return raw.replace(/[\t\n\r]/g, "").trim();
}

function isSafeLink(raw: string): string | null {
  const unwrapped = unwrapWrappedUrl(raw);
  if (/^[/\\]{2}/.test(unwrapped)) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(unwrapped)?.[1]?.toLowerCase();
  if (scheme !== undefined && !LINK_SCHEMES.has(scheme)) return null;
  return unwrapped;
}

function resolveMediaSource(raw: string, inlineImages: ReadonlyMap<string, string>): string | null {
  const normalized = normalizeUrl(raw);
  const cid = /^cid:(.+)$/i.exec(normalized)?.[1];
  if (cid !== undefined) return inlineImages.get(contentIdKey(cid)) ?? null;
  const dataMatch = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,([a-z0-9+/=\s]+)$/i.exec(
    normalized,
  );
  if (dataMatch?.[1] !== undefined) {
    const payload = dataMatch[1].replace(/\s+/g, "");
    return payload.length >= 32 ? normalized : null;
  }
  if (!REMOTE_URL.test(normalized)) return null;
  return normalized.replace(HTTP_PORT, "$1").replace(REMOTE_URL, "https://");
}

function cleanCssText(css: string, inlineImages: ReadonlyMap<string, string>): string {
  return css
    .replace(CSS_ESCAPES, "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(CSS_URL, (_match, doubleQuoted?: string, quoted?: string, bare = "") => {
      const resolved = resolveMediaSource(doubleQuoted ?? quoted ?? bare, inlineImages);
      return resolved === null ? "none" : `url("${resolved.replace(/["\\\n]/g, "")}")`;
    })
    .replace(/expression\s*\(/gi, "(")
    .replace(/(?:-moz-binding|behavior)\s*:[^;"}]*/gi, "")
    .replace(/<(?!!--)/g, "\\3c ");
}

function sanitizeAttribute(
  tagName: string,
  attr: Attribute,
  inlineImages: ReadonlyMap<string, string>,
): Attribute | null {
  const { name, value } = attr;
  const tagSpecific = TAG_ATTRS.get(tagName);
  if (!SHARED_ATTRS.has(name) && !(tagSpecific?.has(name) ?? false)) return null;
  if (name === "style") return { name, value: cleanCssText(value, inlineImages) };
  if (name === "background" || (tagName === "img" && name === "src")) {
    const resolved = resolveMediaSource(value, inlineImages);
    return resolved === null ? null : { name, value: resolved };
  }
  if (tagName === "a" && name === "href") {
    const safe = isSafeLink(value);
    return safe === null ? null : { name, value: safe };
  }
  return { name, value };
}

function sanitizeAttrs(
  tagName: string,
  attrs: ReadonlyArray<Attribute>,
  inlineImages: ReadonlyMap<string, string>,
): Array<Attribute> {
  const cleaned: Array<Attribute> = [];
  for (const attr of attrs) {
    const next = sanitizeAttribute(tagName, attr, inlineImages);
    if (next !== null) cleaned.push(next);
  }
  if (tagName === "a") {
    cleaned.push({ name: "rel", value: "noopener noreferrer" });
  }
  return cleaned;
}

function sanitizeBodyWrapper(
  node: Element,
  parent: ParentNode,
  kept: Array<ChildNode>,
  inlineImages: ReadonlyMap<string, string>,
): void {
  const bg = node.attrs.find((a) => a.name === "bgcolor")?.value;
  const existing = node.attrs.find((a) => a.name === "style")?.value ?? "";
  const combined = `${bg !== undefined ? `background-color:${bg};` : ""}${existing}`;
  const rawAttrs = node.attrs.filter((a) => a.name !== "bgcolor" && a.name !== "style");
  if (combined.length > 0) rawAttrs.push({ name: "style", value: combined });
  node.tagName = "div";
  node.nodeName = "div";
  node.attrs = sanitizeAttrs("div", rawAttrs, inlineImages);
  const children: Array<ChildNode> = [];
  sanitizeChildren(node.childNodes, node, children, inlineImages);
  node.childNodes = children;
  node.parentNode = parent;
  kept.push(node);
}

function sanitizeElement(
  node: Element,
  parent: ParentNode,
  kept: Array<ChildNode>,
  inlineImages: ReadonlyMap<string, string>,
): void {
  if (BLOCK_WRAPPER.test(node.tagName)) {
    node.tagName = "div";
    node.nodeName = "div";
  }
  const tag = node.tagName;
  if (DROP_SUBTREE_TAGS.has(tag)) return;
  if (tag === "html" || tag === "head") {
    sanitizeChildren(node.childNodes, parent, kept, inlineImages);
    return;
  }
  if (tag === "body") {
    sanitizeBodyWrapper(node, parent, kept, inlineImages);
    return;
  }
  if (!ALLOWED_TAGS.has(tag)) {
    sanitizeChildren(node.childNodes, parent, kept, inlineImages);
    return;
  }
  if (tag === "style") {
    const css = node.childNodes.map((c) => (isTextNode(c) ? c.value : "")).join("");
    const safeCss = cleanCssText(css, inlineImages);
    node.attrs = sanitizeAttrs("style", node.attrs, inlineImages);
    node.childNodes =
      safeCss.length > 0 ? [{ nodeName: "#text", value: safeCss, parentNode: node }] : [];
    node.parentNode = parent;
    kept.push(node);
    return;
  }
  node.attrs = sanitizeAttrs(tag, node.attrs, inlineImages);
  if (tag === "img" && !node.attrs.some((a) => a.name === "src")) return;
  const children: Array<ChildNode> = [];
  sanitizeChildren(node.childNodes, node, children, inlineImages);
  node.childNodes = children;
  node.parentNode = parent;
  kept.push(node);
}

function sanitizeChildren(
  nodes: ReadonlyArray<ChildNode>,
  parent: ParentNode,
  kept: Array<ChildNode>,
  inlineImages: ReadonlyMap<string, string>,
): void {
  for (const node of nodes) {
    if (isTextNode(node)) {
      node.parentNode = parent;
      kept.push(node);
    } else if (isElement(node) && String(node.namespaceURI) === HTML_NS) {
      sanitizeElement(node, parent, kept, inlineImages);
    }
  }
}

function isNestedTooDeep(root: ParentNode): boolean {
  let level: ReadonlyArray<ParentNode> = [root];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > MAX_DEPTH) return true;
    level = level.flatMap((parent) => parent.childNodes.filter(isElement));
  }
  return false;
}

/**
 * Sanitizes an email's HTML body for safe sandboxed iframe rendering with `cid:` inline images.
 * Returns nothing for markup nested too deep to walk, so the message is shown as its text.
 */
export function sanitizeMailHtml(
  html: string,
  inlineImages: ReadonlyMap<string, string> = new Map(),
): string {
  const trimmed = html.trim();
  if (trimmed.length === 0) return "";
  const doc = parse(trimmed);
  if (isNestedTooDeep(doc)) return "";
  const fragment: DefaultTreeAdapterMap["documentFragment"] = {
    nodeName: "#document-fragment",
    childNodes: [],
  };
  sanitizeChildren(doc.childNodes, fragment, fragment.childNodes, inlineImages);
  return serialize(fragment).trim();
}
