import { removeJoinText } from "@airdust/shared/calendar/calendarLinks";
import { dropMeetNotice } from "@airdust/shared/calendar/eventNotes";

const BLOCK_RE = /^(?:p|div|tr|h[1-6]|li|ul|ol)$/;
const HTML_TAG_RE =
  /<(?:p|div|br|span|a|ul|ol|li|b|strong|i|em|u|s|h[1-6]|table|thead|tbody|tr|td|th|html|head|body|font|style|script|blockquote|pre|code|hr|img)\b[^>]*>/i;

function readHrefTarget(href: string): string | undefined {
  if (/^https?:\/\//i.test(href)) return href;
  if (/^mailto:/i.test(href)) return href.slice(7).split("?")[0]?.trim() || undefined;
  return undefined;
}

function collectLink(node: Element, out: Array<string>): void {
  const start = out.length;
  for (const child of node.childNodes) collectText(child, out);
  const target = readHrefTarget(node.getAttribute("href")?.trim() ?? "");
  const label = out.slice(start).join("");
  if (target !== undefined && !label.toLowerCase().includes(target.toLowerCase())) {
    out.push(label.trim() === "" ? target : ` (${target})`);
  }
}

function collectText(node: Node, out: Array<string>): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(node.textContent ?? "");
    return;
  }
  if (!(node instanceof Element)) return;
  const tag = node.tagName.toLowerCase();
  if (tag === "script" || tag === "style") return;
  if (tag === "a") {
    collectLink(node, out);
    return;
  }
  if (tag === "br") out.push("\n");
  if (tag === "li") out.push("\n• ");
  for (const child of node.childNodes) collectText(child, out);
  if (BLOCK_RE.test(tag)) out.push("\n");
}

/** The notes of an event as plain text, without what the call service added to them. */
export function toPlainNotes(description: string): string {
  const cleaned = dropMeetNotice(description);
  if (!HTML_TAG_RE.test(cleaned)) return removeJoinText(cleaned).trim();
  if (typeof DOMParser === "undefined") {
    return removeJoinText(cleaned.replaceAll(/<[^>]+>/g, " ")).trim();
  }
  const { body } = new DOMParser().parseFromString(cleaned, "text/html");
  const parts: Array<string> = [];
  collectText(body, parts);
  const text = parts
    .join("")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  return removeJoinText(text).trim();
}
