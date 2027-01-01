import { findHistoryStart } from "@airdust/shared/mail/mailHistory";

import type { HostLook } from "./mailTheme.ts";

const IN_HISTORY = "airdust-history";
const IS_FOLDED = "airdust-history-folded";
const BUTTON_ID = "airdust-history-button";
const HOLDS_NO_BUTTON = "table, tbody, thead, tr, ul, ol";
const DOTS = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
</svg>`;

/** Whether the earlier mails that a mail repeats are out of sight, and who hears of a change. */
export interface HistoryFold {
  readonly isFolded: boolean;
  readonly onChange: (isFolded: boolean) => void;
}

interface Line {
  text: string;
  readonly start: Text;
}

/** Reads the lines of a mail as they are laid out, with a mark on the quoted ones as in plain text. */
function readLines(body: HTMLElement): ReadonlyArray<Line> {
  const lines: Array<Line> = [];
  let isNewLine = true;
  const readText = (node: Text, isQuoted: boolean) => {
    const words = node.data.replaceAll(/\s+/g, " ");
    const line = lines.at(-1);
    if (line !== undefined && !isNewLine) line.text += words;
    else if (words.trim() !== "") {
      lines.push({ text: `${isQuoted ? "> " : ""}${words.trimStart()}`, start: node });
      isNewLine = false;
    }
  };
  const read = (parent: Element, isQuoted: boolean) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) readText(node as Text, isQuoted);
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const element = node as Element;
      const { display } = getComputedStyle(element);
      if (display === "none") continue;
      const hasOwnLine = element.tagName === "BR" || !/^(?:inline|table-cell)/.test(display);
      isNewLine ||= hasOwnLine;
      read(element, isQuoted || element.tagName === "BLOCKQUOTE");
      isNewLine ||= hasOwnLine;
    }
  };
  read(body, false);
  return lines;
}

function isBlank(node: Node): boolean {
  if (node.nodeType === Node.COMMENT_NODE) return true;
  const hasPicture =
    node.nodeType === Node.ELEMENT_NODE &&
    (node as Element).matches("img, svg, video, :has(img, svg, video)");
  return !hasPicture && node.textContent?.trim() === "";
}

function listBlanksBefore(node: Node): ReadonlyArray<Node> {
  const blanks: Array<Node> = [];
  let before = node.previousSibling;
  while (before !== null && isBlank(before)) {
    blanks.push(before);
    before = before.previousSibling;
  }
  return blanks.toReversed();
}

/** Finds the largest part of the mail that starts with this text. */
function findOutermost(text: Node, body: HTMLElement): Node {
  const { parentNode: parent } = text;
  const [firstBlank = text] = listBlanksBefore(text);
  const isOutermost = parent === null || parent === body || firstBlank !== parent.firstChild;
  return isOutermost ? text : findOutermost(parent, body);
}

/** Lists a part of the mail with the blank lines above it and all that comes after it. */
function listFrom(first: Node, body: HTMLElement): ReadonlyArray<Node> {
  const nodes: Array<Node> = [...listBlanksBefore(first), first];
  for (let inside: Node | null = first; inside !== null && inside !== body;) {
    for (let next = inside.nextSibling; next !== null; next = next.nextSibling) nodes.push(next);
    inside = inside.parentNode;
  }
  return nodes;
}

function markHistory(node: Node): void {
  if (node.nodeType === Node.ELEMENT_NODE) {
    (node as Element).classList.add(IN_HISTORY);
  } else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim() !== "") {
    const holder = node.ownerDocument!.createElement("span");
    holder.className = IN_HISTORY;
    (node as Text).replaceWith(holder);
    holder.append(node);
  }
}

function addButton(doc: Document, first: Node, look: HostLook): HTMLButtonElement {
  const style = doc.createElement("style");
  style.textContent = `
    body.${IS_FOLDED} .${IN_HISTORY} { display: none !important; }
    #${BUTTON_ID} {
      display: flex; align-items: center; justify-content: center; width: 34px; height: 22px;
      margin: 14px 0; padding: 0; border: 0; border-radius: 11px; cursor: pointer;
      color: ${look.secondary}; background: color-mix(in srgb, ${look.ink} 8%, transparent);
    }
    #${BUTTON_ID}:hover { color: ${look.ink}; background: color-mix(in srgb, ${look.ink} 14%, transparent); }
    #${BUTTON_ID}:focus-visible { outline: 2px solid ${look.muted}; outline-offset: 2px; }
  `;
  doc.head.append(style);
  const button = doc.createElement("button");
  button.id = BUTTON_ID;
  button.type = "button";
  button.innerHTML = DOTS;
  const holder = first.parentElement;
  if (holder?.matches(HOLDS_NO_BUTTON)) holder.closest("table, ul, ol")?.after(button);
  else holder?.insertBefore(button, first);
  return button;
}

/**
 * Puts the earlier mails that a mail repeats behind a button. What was written between or below the
 * quoted lines is never hidden, as the quote then belongs to it.
 */
export function foldHistory(
  doc: Document,
  look: HostLook,
  { isFolded, onChange }: HistoryFold,
): void {
  const { body } = doc;
  const lines = readLines(body);
  const start = findHistoryStart(
    lines.map(({ text }) => text),
    true,
  );
  const text = start === undefined ? undefined : lines[start]?.start;
  if (text === undefined) return;
  const first = findOutermost(text, body);
  const history = listFrom(first, body);
  const button = addButton(doc, history[0] ?? first, look);
  for (const node of history) markHistory(node);
  const show = (isNowFolded: boolean) => {
    body.classList.toggle(IS_FOLDED, isNowFolded);
    const label = isNowFolded ? "Show earlier mails" : "Hide earlier mails";
    button.title = label;
    button.ariaLabel = label;
    button.ariaExpanded = String(!isNowFolded);
  };
  show(isFolded);
  button.addEventListener("click", () => {
    const isNowFolded = !body.classList.contains(IS_FOLDED);
    show(isNowFolded);
    onChange(isNowFolded);
  });
}
