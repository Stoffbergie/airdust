import type { NoteSpan } from "@airdust/contracts";
import { type ItemPlace, readItemLink, writeItemLink } from "@airdust/shared/links/itemLink";

import { isItemSpan, NOTE_ICON_ATTRIBUTE } from "../insert/noteItemLinks.ts";

const OPENABLE_SCHEMES = ["https:", "http:", "mailto:"];
const FORMAT_TAGS = [
  ["bold", "b"],
  ["italic", "i"],
  ["underline", "u"],
  ["strike", "s"],
  ["highlight", "mark"],
] as const;

/** Gives the address of a link that may be opened, or nothing for any other kind of link. */
export function readOpenableAddress(href: string): string | undefined {
  const trimmed = href.trim();
  const scheme = OPENABLE_SCHEMES.find((known) => trimmed.toLowerCase().startsWith(known));
  return scheme === undefined ? undefined : scheme + trimmed.slice(scheme.length);
}

function createLinkElement(href: string): HTMLElement {
  const element = document.createElement("a");
  const address = readOpenableAddress(href);
  if (address !== undefined) {
    element.href = address;
    element.target = "_blank";
    element.rel = "noopener noreferrer";
  }
  element.title = href;
  return element;
}

/** Makes the button for a mail, chat or event. The caret goes past it as if it were one letter. */
function createItemElement(place: ItemPlace): HTMLElement {
  const element = document.createElement("a");
  element.className = "note-item";
  element.contentEditable = "false";
  element.role = "link";
  element.tabIndex = 0;
  element.dataset["itemLink"] = writeItemLink(place);
  element.dataset["handlesArrows"] = "";
  const icon = document.querySelector(
    `[${NOTE_ICON_ATTRIBUTE}="${place.source}"]`,
  )?.firstElementChild;
  if (icon) element.append(icon.cloneNode(true));
  return element;
}

function createItemName(words: Node): HTMLElement {
  const name = document.createElement("span");
  name.className = "note-item-name";
  name.append(words);
  return name;
}

function createSpanNode(span: NoteSpan): Node {
  let node: Node = document.createTextNode(span.text);
  for (const [format, tag] of FORMAT_TAGS) {
    if (span[format] !== true) continue;
    const element = document.createElement(tag);
    element.append(node);
    node = element;
  }
  if (span.href === undefined) return node;
  const place = readItemLink(span.href);
  const link = place === undefined ? createLinkElement(span.href) : createItemElement(place);
  link.append(place === undefined ? node : createItemName(node));
  return link;
}

/**
 * Fills an element with styled words. An empty line keeps its height, and there is a place for the
 * caret after a button at the end.
 */
export function fillWithSpans(element: HTMLElement, spans: ReadonlyArray<NoteSpan>): void {
  const last = spans.at(-1);
  const endsWithBreak = last === undefined || last.text.endsWith("\n") || isItemSpan(last);
  element.replaceChildren(
    ...spans.map(createSpanNode),
    ...(endsWithBreak ? [document.createElement("br")] : []),
  );
}
