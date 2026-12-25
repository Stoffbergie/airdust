import { parseFragment } from "parse5";

const HIDDEN_ELEMENTS = new Set(["script", "style", "title"]);
const BLOCK_BREAK_TAGS = new Set([
  "p",
  "div",
  "li",
  "tr",
  "table",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
]);
const INVISIBLE_PADDING = /(?:\s|\u00ad|\u034f|\u200b|\u200c|\u200d|\u2060|\ufeff){2,}/g;

/** The end of the comment at `start`. One that is never closed runs to the end, as in a browser. */
function endOfComment(html: string, start: number): number {
  const end = /--!?>/g;
  end.lastIndex = start + 4;
  return end.exec(html) === null ? html.length : end.lastIndex;
}

/** Leaves out HTML comments. */
export function withoutComments(html: string): string {
  const kept: Array<string> = [];
  let cursor = 0;
  let commentStart = html.indexOf("<!--");
  while (commentStart >= 0) {
    kept.push(html.slice(cursor, commentStart));
    cursor = endOfComment(html, commentStart);
    commentStart = html.indexOf("<!--", cursor);
  }
  return kept.join("") + html.slice(cursor);
}

function endOfMarkup(html: string, start: number): number {
  if (html.startsWith("<!--", start)) return endOfComment(html, start);
  const end = html.indexOf(">", start + 1);
  return end < 0 ? html.length : end + 1;
}

function endOfHiddenElement(html: string, tagName: string, start: number): number {
  const closingTag = new RegExp(`</${tagName}(?=[\\s/>])`, "gi");
  closingTag.lastIndex = start;
  return closingTag.exec(html) === null ? html.length : endOfMarkup(html, closingTag.lastIndex - 1);
}

function breakAfterTag(tagName: string, isClosing: boolean): string {
  if (tagName === "br" || tagName === "li") return "\n";
  if (!isClosing) return BLOCK_BREAK_TAGS.has(tagName) ? " " : "";
  if (tagName === "td" || tagName === "th") return " ";
  return BLOCK_BREAK_TAGS.has(tagName) ? "\n" : "";
}

function stripMarkup(html: string): string {
  const out: Array<string> = [];
  let cursor = 0;
  let isPreformatted = false;
  while (cursor < html.length) {
    const tagStart = html.indexOf("<", cursor);
    const textEnd = tagStart < 0 ? html.length : tagStart;
    const text = html.slice(cursor, textEnd);
    out.push(isPreformatted ? text : text.replace(/\s+/g, " "));
    if (tagStart < 0) break;
    const markupStart = html.slice(tagStart, tagStart + 24);
    if (!/^<[a-z/!?]/i.test(markupStart)) {
      out.push("<");
      cursor = tagStart + 1;
      continue;
    }
    cursor = endOfMarkup(html, tagStart);
    const tag = /^<(\/?)([a-z][^\s/>]*)/i.exec(markupStart);
    if (tag === null) continue;
    const tagName = (tag[2] ?? "").toLowerCase();
    const isClosing = tag[1] === "/";
    if (tagName === "pre") isPreformatted = !isClosing;
    if (!isClosing && HIDDEN_ELEMENTS.has(tagName)) {
      cursor = endOfHiddenElement(html, tagName, cursor);
    }
    out.push(breakAfterTag(tagName, isClosing));
  }
  return out.join("");
}

/** Reads `&amp;`-style escapes as the characters they stand for. */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  const [decoded] = parseFragment(text.replaceAll("<", "&lt;")).childNodes;
  return decoded !== undefined && "value" in decoded ? decoded.value : text;
}

/** Strips HTML tags cleanly into readable plain-text paragraphs for mail preview/display. */
export function htmlToParagraphs(html: string): Array<string> {
  return stripMarkup(html)
    .split(/\n+/)
    .map((line) => decodeEntities(line).replace(INVISIBLE_PADDING, " ").trim())
    .filter((line) => line.length > 0);
}
