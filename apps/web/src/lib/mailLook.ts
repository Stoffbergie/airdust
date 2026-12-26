import { type Colour, isPlainInk, layOver, readColour, WHITE } from "./mailColour.ts";
import { isDesigned } from "./mailDesign.ts";
import {
  changeMarker,
  changePseudos,
  effectiveInkText,
  isSvgText,
  pickInk,
  type StyleChange as Change,
} from "./mailInk.ts";
import { disableDarkMediaQueries } from "./mailMedia.ts";
import { isPainted, type MailPart, readMailParts } from "./mailParts.ts";
import { makeRoomyControls } from "./mailRoomy.ts";

/** How text looks in the app around a mail. */
export interface HostLook {
  readonly fontFamily: string;
  readonly ink: string;
  /** The colour of the line under a link. */
  readonly underline: string;
  readonly canvas: string;
  readonly colorScheme: string;
}

const TEXT_SIZE = 15;
const LEAST_TEXT_SIZE = 12;
const MOST_TEXT_SIZE = 17;
const RESTYLED_AT_MOST = 3_000;
const SIDES = ["top", "right", "bottom", "left"];
const OWN_FONT =
  'pre, code, tt, kbd, samp, [data-own-font], [style*="wingdings" i], [style*="webdings" i], [style*="symbol" i], [face*="wingdings" i], [face*="webdings" i], [face*="symbol" i]';
const SYMBOL_FONT_RE = /\b(?:wingdings|webdings|symbol)\b/i;
const TEXT_TAGS = new Set(["LI", "A", "INPUT", "TEXTAREA", "SELECT"]);

/** The rules a mail without a design of its own is shown by. Its own margins win. */
export const PLAIN_MAIL_CSS = `
  html[data-look="plain"] body {
    font-size: ${String(TEXT_SIZE)}px;
    line-height: 1.6 !important;
    letter-spacing: -0.003em;
  }
  html[data-look="plain"] body :not(${OWN_FONT}) {
    font-family: inherit !important;
  }
  html[data-look="plain"] body :not(${OWN_FONT}):not([data-own-line]) {
    line-height: inherit !important;
  }
  html[data-look="plain"] [data-plain-before]::before {
    color: var(--airdust-before-ink) !important;
    -webkit-text-fill-color: var(--airdust-before-ink) !important;
  }
  html[data-look="plain"] [data-plain-after]::after {
    color: var(--airdust-after-ink) !important;
    -webkit-text-fill-color: var(--airdust-after-ink) !important;
  }
  html[data-look="plain"] [data-plain-before-bg]::before {
    background: none !important;
  }
  html[data-look="plain"] [data-plain-after-bg]::after {
    background: none !important;
  }
  html[data-look="plain"] [data-plain-marker]::marker {
    color: var(--airdust-marker-ink) !important;
  }
  :where(html[data-look="plain"]) :where(p, ul, ol) { margin: 0 0 10px; }
  html[data-look="plain"] :where(body > :last-child) { margin-bottom: 0; }`;

function changeSize({ element, style }: MailPart): Array<Change> {
  const size = Number.parseFloat(style.fontSize);
  if (size < LEAST_TEXT_SIZE || size > MOST_TEXT_SIZE) return [];
  const clipsWidth = style.overflowX === "hidden" || style.overflowX === "clip";
  if (size < TEXT_SIZE && clipsWidth && element.clientWidth > 0) return [];
  return [[element, "font-size", `${String(TEXT_SIZE)}px`]];
}

function changeLinkDecoration(
  element: HTMLElement,
  style: CSSStyleDeclaration,
  underline: string,
): Array<Change> {
  const kept = style.textDecorationLine
    .split(/\s+/)
    .filter((token) => token !== "" && token !== "none" && token !== "underline");
  const isAtomicInline = style.display.startsWith("inline-") && style.display !== "inline";
  if (element.tagName === "A" || isAtomicInline) {
    const lines = ["underline", ...kept].join(" ");
    return [
      [element, "text-decoration", `${lines} ${underline}`],
      [element, "text-underline-offset", "3px"],
    ];
  }
  if (!style.textDecorationLine.includes("underline")) return [];
  return [[element, "text-decoration-line", kept.length > 0 ? kept.join(" ") : "none"]];
}

function changeText(part: MailPart, look: HostLook): Array<Change> {
  const { element, style, isInLink, isOnPaint } = part;
  const shownInk = effectiveInkText(element, style);
  const own = readColour(shownInk);
  const picked = pickInk(part, look.ink);
  const changes: Array<Change> = [];
  if (picked !== shownInk || (own !== undefined && own.alpha > 0)) {
    if (isSvgText(element)) {
      changes.push([element, "fill", picked]);
    } else {
      changes.push([element, "color", picked]);
      if (style.webkitTextFillColor !== "" && style.webkitTextFillColor !== style.color) {
        changes.push([element, "-webkit-text-fill-color", picked]);
      }
    }
  }
  if (!isInLink || isOnPaint) return changes;
  changes.push(...changeLinkDecoration(element, style, look.underline));
  return changes;
}

/** Draws black lines, as of a table, in the ink of the app while keeping their alpha. */
function changeLines({ element, style }: MailPart, ink: string): Array<Change> {
  if (style.borderStyle === "none" || style.display === "contents") return [];
  const inkColour = readColour(ink);
  return SIDES.flatMap((side): Array<Change> => {
    const colour = readColour(style.getPropertyValue(`border-${side}-color`));
    if (colour === undefined || colour.alpha === 0 || !isPlainInk(colour)) return [];
    const next =
      colour.alpha < 1 && inkColour !== undefined
        ? `rgb(${inkColour.red} ${inkColour.green} ${inkColour.blue} / ${String(colour.alpha)})`
        : ink;
    return [[element, `border-${side}-color`, next]];
  });
}

/** Puts under a picture what its sender had there, as it may be see-through or never come. */
function layWhiteUnder({ element, style }: MailPart): Array<Change> {
  const own = readColour(style.backgroundColor);
  if (own === undefined) return [];
  const { red, green, blue } = layOver(own, WHITE);
  return [[element, "background-color", `rgb(${red} ${green} ${blue})`]];
}

function applyDarkImageBacking(part: MailPart, colorScheme: string): Array<Change> {
  if (colorScheme !== "dark" || part.isOnPaint || part.element.tagName !== "IMG") return [];
  const img = part.element as HTMLImageElement;
  if (img.offsetWidth > 2 && img.offsetHeight > 2) {
    return [[img, "background-color", "rgb(255 255 255)"]];
  }
  if (!img.complete || img.offsetWidth === 0 || img.offsetHeight === 0) {
    img.dataset["darkBack"] = "1";
  }
  return [];
}

function hasClippedLine({ element, style }: MailPart): boolean {
  if (style.overflowY !== "hidden" && style.overflowY !== "clip") return false;
  const line = Number.parseFloat(style.lineHeight);
  return (
    (Number.isFinite(line) && line < TEXT_SIZE * 1.6) ||
    (element.clientHeight > 0 && element.clientHeight < TEXT_SIZE * 1.55)
  );
}

function needsTextChange(part: MailPart): boolean {
  return part.textLength > 0 || TEXT_TAGS.has(part.element.tagName) || isSvgText(part.element);
}

function changePart(view: Window, part: MailPart, look: HostLook): Array<Change> {
  const changes = changeSize(part);
  if (SYMBOL_FONT_RE.test(part.style.fontFamily)) part.element.dataset["ownFont"] = "1";
  if (hasClippedLine(part)) part.element.dataset["ownLine"] = "1";
  const pseudo = changePseudos(view, part, look.ink);
  changes.push(...pseudo.changes);
  changes.push(...changeMarker(view, part, look.ink));
  if (needsTextChange(part)) {
    changes.push(...changeText(part, look));
  } else if (pseudo.hasUnpainted && part.isInLink && !part.isOnPaint) {
    changes.push(...changeLinkDecoration(part.element, part.style, look.underline));
  }
  if (part.isWhitePage) changes.push([part.element, "background", "none"]);
  if (part.isPictureOnPage) changes.push(...layWhiteUnder(part));
  changes.push(...applyDarkImageBacking(part, look.colorScheme));
  if (!part.isOnPaint) changes.push(...changeLines(part, look.ink));
  return changes;
}

function showAsPlainMail(
  view: Window,
  parts: ReadonlyArray<MailPart>,
  page: Colour,
  look: HostLook,
): void {
  const { body, documentElement } = view.document;
  const measuredScheme = view.getComputedStyle(body).colorScheme;
  const bodyScheme =
    measuredScheme === "normal" || measuredScheme === "" ? "light" : measuredScheme;
  const plainParts = isPainted(view.getComputedStyle(documentElement))
    ? readMailParts(view, page, true)
    : parts;
  const changes = plainParts.flatMap((part) => changePart(view, part, look));
  documentElement.dataset["look"] = "plain";
  documentElement.style.setProperty("color-scheme", look.colorScheme, "important");
  documentElement.style.setProperty("background-color", "transparent", "important");
  documentElement.style.setProperty("background-image", "none", "important");
  body.style.setProperty("color-scheme", bodyScheme, "important");
  body.style.setProperty("font-family", look.fontFamily, "important");
  body.style.setProperty("color", look.ink, "important");
  for (const [element, property, value] of changes) {
    element.style.setProperty(property, value, "important");
  }
}

/**
 * Shows a mail without a design of its own in the app's font, text size and colours. Returns
 * whether it does have one, and keeps its look. So does a mail of very many parts, as going through
 * them all would hold up the app.
 */
export function applyMailLook(
  doc: Document,
  look: HostLook,
): {
  readonly isDesigned: boolean;
  readonly refreshRoomy: () => void;
  readonly resetRoomy: () => void;
} {
  const { defaultView: view, body } = doc;
  const page = readColour(look.canvas);
  const noop = () => undefined;
  if (view === null || page === undefined) {
    return { isDesigned: true, refreshRoomy: noop, resetRoomy: noop };
  }
  disableDarkMediaQueries(doc);
  const isLarge = body.querySelectorAll("*").length > RESTYLED_AT_MOST;
  const parts = isLarge ? [] : readMailParts(view, page);
  if (isLarge || isDesigned(parts)) {
    const roomy = makeRoomyControls(view);
    roomy.refreshRoomy();
    return { isDesigned: true, ...roomy };
  }
  showAsPlainMail(view, parts, page, look);
  return { isDesigned: false, refreshRoomy: noop, resetRoomy: noop };
}
