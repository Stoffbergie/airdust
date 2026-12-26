import { type Colour, layOver, readColour, WHITE } from "./mailColour.ts";
import { isDesigned } from "./mailDesign.ts";
import { capturePlainReset } from "./mailFrameDocument.ts";
import {
  changeLines,
  changeLinkDecoration,
  effectiveInkText,
  fixTransparentPaintedText,
  isSvgText,
  pickInk,
  type StyleChange as Change,
} from "./mailInk.ts";
import {
  collectTypoPseudoElements,
  disableDarkMediaQueries,
  type TypoPseudos,
} from "./mailMedia.ts";
import { isPainted, type MailPart, readMailParts } from "./mailParts.ts";
import {
  changeMarker,
  changePseudos,
  changeTypoPseudos,
  type MarkerContext,
} from "./mailPseudoInk.ts";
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
const SYMBOL_FONT_RE = /\b(?:wingdings|webdings|symbol)\b/i;
const OWN_FONT_TAGS = new Set(["PRE", "CODE", "TT", "KBD", "SAMP"]);
const TEXT_TAGS = new Set(["LI", "A", "INPUT", "TEXTAREA", "SELECT"]);

function changeSize({ element, style }: MailPart): Array<Change> {
  const size = Number.parseFloat(style.fontSize);
  if (size < LEAST_TEXT_SIZE || size > MOST_TEXT_SIZE) return [];
  const clipsWidth = style.overflowX === "hidden" || style.overflowX === "clip";
  if (size < TEXT_SIZE && clipsWidth && element.clientWidth > 0) return [];
  return [[element, "font-size", `${String(TEXT_SIZE)}px`]];
}

function changeText(part: MailPart, look: HostLook): Array<Change> {
  const { element, style, isInLink, isOnPaint } = part;
  const shownInk = effectiveInkText(element, style);
  const own = readColour(shownInk);
  const changes: Array<Change> = [];
  if (own !== undefined && own.alpha === 0) {
    changes.push(...fixTransparentPaintedText(part, look.ink));
  } else {
    const picked = pickInk(part, look.ink);
    if (picked !== shownInk || (own !== undefined && own.alpha > 0)) {
      if (isSvgText(element)) {
        changes.push([element, "fill", picked]);
      } else {
        changes.push(
          [element, "color", picked],
          [element, "-webkit-text-fill-color", "currentcolor"],
        );
      }
    }
  }
  if (!isInLink || isOnPaint) return changes;
  changes.push(...changeLinkDecoration(element, style, look.underline));
  return changes;
}

function layWhiteUnder({ element, style }: MailPart): Array<Change> {
  const own = readColour(style.backgroundColor);
  if (own === undefined) return [];
  const { red, green, blue } = layOver(own, WHITE);
  return [[element, "background-color", `rgb(${red} ${green} ${blue})`]];
}

function changePartBackground(part: MailPart, look: HostLook): Array<Change> {
  const tag = part.element.tagName;
  if (!part.isOnPaint && (tag === "SELECT" || tag === "OPTION")) {
    return [
      [part.element, "color-scheme", look.colorScheme],
      [part.element, "background-color", look.canvas],
    ];
  }
  const changes: Array<Change> = [];
  if (part.isWhitePage) {
    changes.push(
      part.style.backgroundImage !== "none"
        ? [part.element, "background-color", "transparent"]
        : [part.element, "background", "none"],
    );
  }
  if (part.isPictureOnPage) changes.push(...layWhiteUnder(part));
  return changes;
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

interface PlainPartContext extends MarkerContext {
  readonly typoPseudos: TypoPseudos;
}

function keepsOwnFont(element: HTMLElement): boolean {
  return (
    OWN_FONT_TAGS.has(element.tagName) ||
    element.dataset["ownFont"] === "1" ||
    element.closest("pre, code, tt, kbd, samp") !== null
  );
}

function primaryFontName(fontFamily: string): string {
  return (fontFamily.split(",")[0] ?? "")
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .toLowerCase();
}

function overrideInlineFont(view: Window, part: MailPart, look: HostLook): Array<Change> {
  if (SYMBOL_FONT_RE.test(part.style.fontFamily)) part.element.dataset["ownFont"] = "1";
  if (part.element === view.document.body || keepsOwnFont(part.element)) return [];
  const hasInlineImp = part.element.style.getPropertyPriority("font-family") === "important";
  const hasForeignFont =
    needsTextChange(part) &&
    primaryFontName(part.style.fontFamily) !== primaryFontName(look.fontFamily);
  if (!hasInlineImp && !hasForeignFont) return [];
  return [[part.element, "font-family", "inherit"]];
}

function changePart(
  view: Window,
  part: MailPart,
  context: PlainPartContext,
  look: HostLook,
): Array<Change> {
  const changes = [...changeSize(part), ...overrideInlineFont(view, part, look)];
  if (hasClippedLine(part)) part.element.dataset["ownLine"] = "1";
  const pseudo = changePseudos(view, part, look.ink);
  const typo = {
    firstLetter: context.typoPseudos.firstLetter.has(part.element),
    firstLine: context.typoPseudos.firstLine.has(part.element),
  };
  changes.push(
    ...pseudo.changes,
    ...changeTypoPseudos(view, part, typo, look.ink),
    ...changeMarker(view, part, context, look.ink),
  );
  if (needsTextChange(part)) changes.push(...changeText(part, look));
  else if (pseudo.hasUnpainted && part.isInLink && !part.isOnPaint) {
    changes.push(...changeLinkDecoration(part.element, part.style, look.underline));
  }
  changes.push(
    ...changePartBackground(part, look),
    ...applyDarkImageBacking(part, look.colorScheme),
  );
  if (!part.isOnPaint) changes.push(...changeLines(part, look.ink));
  return changes;
}

interface PlainMeasureOptions {
  readonly page: Colour;
  readonly look: HostLook;
  readonly bodyScheme: string;
}

function restoreStyleProp(el: HTMLElement, prop: string, val: string, prio: string): void {
  if (val === "") el.style.removeProperty(prop);
  else el.style.setProperty(prop, val, prio);
}

function measurePlainChanges(
  view: Window,
  opts: PlainMeasureOptions,
): {
  readonly plainParts: ReadonlyArray<MailPart>;
  readonly bodyHasOwnPaint: boolean;
  readonly changes: Array<Change>;
} {
  const { body, documentElement } = view.document;
  const prevRootVal = documentElement.style.getPropertyValue("color-scheme");
  const prevRootPrio = documentElement.style.getPropertyPriority("color-scheme");
  const prevBodyVal = body.style.getPropertyValue("color-scheme");
  const prevBodyPrio = body.style.getPropertyPriority("color-scheme");
  documentElement.style.setProperty("color-scheme", opts.look.colorScheme, "important");
  body.style.setProperty("color-scheme", opts.bodyScheme, "important");
  try {
    const plainParts = readMailParts(view, opts.page, true);
    const byElement = new Map<Element | null, MailPart>(plainParts.map((p) => [p.element, p]));
    const bodyPart = byElement.get(body);
    const bodyHasOwnPaint =
      bodyPart !== undefined &&
      !bodyPart.isWhitePage &&
      bodyPart.style.display !== "contents" &&
      isPainted(bodyPart.style, body);
    const context: PlainPartContext = {
      byElement,
      page: opts.page,
      typoPseudos: collectTypoPseudoElements(view.document),
    };
    const changes = plainParts.flatMap((part) => changePart(view, part, context, opts.look));
    return { plainParts, bodyHasOwnPaint, changes };
  } finally {
    restoreStyleProp(documentElement, "color-scheme", prevRootVal, prevRootPrio);
    restoreStyleProp(body, "color-scheme", prevBodyVal, prevBodyPrio);
  }
}

function resolveBodyScheme(measured: string, hostScheme: string): string {
  const isAdaptive = /\blight\b/i.test(measured) && /\bdark\b/i.test(measured);
  if (isAdaptive) return hostScheme === "dark" ? "dark" : "light";
  return /\bdark\b/i.test(measured) ? "dark" : "light";
}

function showAsPlainMail(view: Window, page: Colour, look: HostLook): () => void {
  const { body, documentElement } = view.document;
  const bodyScheme = resolveBodyScheme(view.getComputedStyle(body).colorScheme, look.colorScheme);
  const { plainParts, bodyHasOwnPaint, changes } = measurePlainChanges(view, {
    page,
    look,
    bodyScheme,
  });
  const reset = capturePlainReset(view.document, plainParts, changes);
  documentElement.dataset["look"] = "plain";
  documentElement.style.setProperty("color-scheme", look.colorScheme, "important");
  documentElement.style.setProperty("background-color", "transparent", "important");
  documentElement.style.setProperty("background-image", "none", "important");
  body.style.setProperty("color-scheme", bodyScheme, "important");
  body.style.setProperty("font-family", look.fontFamily, "important");
  if (!bodyHasOwnPaint) body.style.setProperty("color", look.ink, "important");
  for (const [element, property, value] of changes) {
    if (value === "") element.style.removeProperty(property);
    else element.style.setProperty(property, value, "important");
  }
  return reset;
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
  readonly reset: () => void;
} {
  const { defaultView: view, body } = doc;
  const page = readColour(look.canvas);
  const noop = () => undefined;
  if (view === null || page === undefined) {
    return { isDesigned: true, refreshRoomy: noop, reset: noop };
  }
  disableDarkMediaQueries(doc);
  const isLarge = body.querySelectorAll("*").length > RESTYLED_AT_MOST;
  const parts = isLarge ? [] : readMailParts(view, page);
  if (isLarge || isDesigned(parts, doc)) {
    const roomy = makeRoomyControls(view);
    roomy.refreshRoomy();
    return { isDesigned: true, refreshRoomy: roomy.refreshRoomy, reset: roomy.resetRoomy };
  }
  const reset = showAsPlainMail(view, page, look);
  return { isDesigned: false, refreshRoomy: noop, reset };
}
