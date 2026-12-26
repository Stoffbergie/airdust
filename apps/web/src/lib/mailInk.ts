import {
  type Colour,
  type ContrastSurface,
  isPlainInk,
  measureVisibleContrast,
  readColour,
} from "./mailColour.ts";
import type { MailPart } from "./mailParts.ts";

export type StyleChange = readonly [element: HTMLElement, property: string, value: string];

const READABLE_CONTRAST = 3;
const EASY_CONTRAST = 4.5;

function chooseBestInk(
  candidates: ReadonlyArray<string>,
  leastContrast: number,
  scoreOf: (colour: Colour) => number,
  fallback: string,
): string {
  let bestWritten = fallback;
  let bestScore = -1;
  for (const written of candidates) {
    const colour = readColour(written);
    if (colour === undefined) continue;
    const score = scoreOf(colour);
    if (score >= leastContrast) return written;
    if (score > bestScore) {
      bestScore = score;
      bestWritten = written;
    }
  }
  return bestWritten;
}

const SVG_SHAPE_SELECTOR = "rect, circle, ellipse, polygon, path";

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return (
    a.width > 0 &&
    a.height > 0 &&
    b.width > 0 &&
    b.height > 0 &&
    a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top
  );
}

const MIN_SVG_BACKDROP_OPACITY = 0.25;

function readSvgChainOpacity(shape: Element, svg: Element, view: Window): number {
  let opacity = 1;
  for (let cur: Element | null = shape; cur !== null; cur = cur.parentElement) {
    const s = view.getComputedStyle(cur);
    if (s.display === "none") return 0;
    const own = Number(s.opacity);
    if (Number.isFinite(own)) opacity *= Math.min(1, Math.max(0, own));
    if (opacity < MIN_SVG_BACKDROP_OPACITY) return 0;
    if (cur === svg) break;
  }
  return opacity;
}

function isFilledSvgShape(shape: Element, svg: Element, view: Window | null): boolean {
  if (view === null) return true;
  const style = view.getComputedStyle(shape);
  if (style.visibility === "hidden" || style.visibility === "collapse" || style.fill === "none") {
    return false;
  }
  const chainOpacity = readSvgChainOpacity(shape, svg, view);
  if (chainOpacity < MIN_SVG_BACKDROP_OPACITY) return false;
  const fillOpacity = Number.parseFloat(style.fillOpacity);
  const fillAlpha = readColour(style.fill)?.alpha ?? 1;
  const effFillOpacity = Number.isFinite(fillOpacity) ? fillOpacity : 1;
  return chainOpacity * effFillOpacity * fillAlpha >= MIN_SVG_BACKDROP_OPACITY;
}

function isSvgTextOverShapes(element: Element): boolean {
  if (!isSvgText(element)) return false;
  const svg = element.closest("svg");
  if (svg === null) return false;
  const textRect = element.getBoundingClientRect();
  if (textRect.width <= 0 || textRect.height <= 0) return false;
  const view = element.ownerDocument.defaultView;
  for (const shape of svg.querySelectorAll(SVG_SHAPE_SELECTOR)) {
    if (
      rectsOverlap(textRect, shape.getBoundingClientRect()) &&
      isFilledSvgShape(shape, svg, view)
    ) {
      return true;
    }
  }
  return false;
}

/** Whether an element is an inline SVG text element whose colour comes from `fill`. */
export function isSvgText(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  return tag === "text" || tag === "tspan";
}

/** Reads the effective foreground colour CSS string of an element or pseudo-element. */
export function effectiveInkText(element: Element, style: CSSStyleDeclaration): string {
  if (isSvgText(element)) return style.fill;
  return style.webkitTextFillColor !== "" ? style.webkitTextFillColor : style.color;
}

function leastRequiredContrast(own: Colour, part: MailPart, textOpacity = 1): number {
  if (part.paper === undefined) return READABLE_CONTRAST;
  const score = measureVisibleContrast(own, {
    ground: part.paper,
    opacity: part.opacity,
    backdrop: part.paperBackdrop,
    textOpacity,
  });
  return score >= EASY_CONTRAST ? EASY_CONTRAST : READABLE_CONTRAST;
}

const COLOUR_TOKEN_RE = /\b(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb|color)\([^()]+\)/gi;

function pushColourTokens(text: string, out: Array<Colour>): void {
  for (const hit of text.match(COLOUR_TOKEN_RE) ?? []) {
    const c = readColour(hit);
    if (c !== undefined && c.alpha > 0) out.push(c);
  }
}

const OPAQUE_BG_UNKNOWN_RE = /\b(?:url|var|color-mix|light-dark|image-set|cross-fade)\(/i;

function isAllTransparentGradient(bgImage: string): boolean {
  if (OPAQUE_BG_UNKNOWN_RE.test(bgImage)) return false;
  const hits = bgImage.match(COLOUR_TOKEN_RE) ?? [];
  if (hits.length === 0) return false;
  return hits.every((hit) => {
    const c = readColour(hit);
    return c !== undefined && c.alpha === 0;
  });
}

function collectBgClipColours(style: CSSStyleDeclaration, out: Array<Colour>): boolean {
  if (style.backgroundClip !== "text" && style.webkitBackgroundClip !== "text") return false;
  const bgColour = readColour(style.backgroundColor);
  const hasOpaqueBgColour = bgColour !== undefined && bgColour.alpha > 0;
  const hasBgImg = style.backgroundImage !== "none";
  if (!hasBgImg && !hasOpaqueBgColour) return false;
  if (hasBgImg && !hasOpaqueBgColour && isAllTransparentGradient(style.backgroundImage)) {
    return false;
  }
  if (hasBgImg) pushColourTokens(style.backgroundImage, out);
  if (hasOpaqueBgColour) out.push(bgColour);
  return true;
}

function drawnTextEffectColours(style: CSSStyleDeclaration): {
  readonly colours: Array<Colour>;
  readonly hasShadow: boolean;
  readonly hasStroke: boolean;
  readonly hasBgClip: boolean;
} {
  const colours: Array<Colour> = [];
  const hasShadow = style.textShadow !== "" && style.textShadow !== "none";
  if (hasShadow) pushColourTokens(style.textShadow, colours);
  const hasStroke = Number.parseFloat(style.webkitTextStrokeWidth) > 0;
  if (hasStroke) {
    const c = readColour(style.webkitTextStrokeColor);
    if (c !== undefined && c.alpha > 0) colours.push(c);
  }
  const hasBgClip = collectBgClipColours(style, colours);
  return { colours, hasShadow, hasStroke, hasBgClip };
}

/**
 * Restores readable ink for transparent pseudo-elements drawn solely with an unreadable
 * `text-shadow`.
 */
export function pickShadowOnlyPseudoInk(
  part: MailPart,
  ink: string,
  textOpacity = 1,
): string | null {
  if (part.ground === undefined) return null;
  const shadow = part.style.textShadow;
  if (shadow === "" || shadow === "none") return null;
  const colours: Array<Colour> = [];
  pushColourTokens(shadow, colours);
  if (colours.length === 0) return null;
  const surface: ContrastSurface = {
    ground: part.ground,
    opacity: part.opacity,
    backdrop: part.backdrop,
    textOpacity,
  };
  if (colours.some((c) => measureVisibleContrast(c, surface) >= READABLE_CONTRAST)) return null;
  return chooseBestInk(
    [ink, "rgb(0, 0, 0)", "rgb(255, 255, 255)"],
    EASY_CONTRAST,
    (colour) => measureVisibleContrast(colour, surface),
    ink,
  );
}

/** Restores contrast for transparent text rendered via unreadable shadow, stroke, or clipped bg. */
export function fixTransparentPaintedText(part: MailPart, ink: string): Array<StyleChange> {
  if (part.ground === undefined || isSvgText(part.element)) return [];
  const { colours, hasShadow, hasStroke, hasBgClip } = drawnTextEffectColours(part.style);
  if (colours.length === 0 && !hasBgClip) return [];
  const surface: ContrastSurface = {
    ground: part.ground,
    opacity: part.opacity,
    backdrop: part.backdrop,
    textOpacity: 1,
  };
  if (colours.some((c) => measureVisibleContrast(c, surface) >= READABLE_CONTRAST)) return [];
  const picked = chooseBestInk(
    [ink, "rgb(0, 0, 0)", "rgb(255, 255, 255)"],
    EASY_CONTRAST,
    (c) => measureVisibleContrast(c, surface),
    ink,
  );
  const out: Array<StyleChange> = [
    [part.element, "color", picked],
    [part.element, "-webkit-text-fill-color", "currentcolor"],
  ];
  if (hasShadow) out.push([part.element, "text-shadow", "none"]);
  if (hasStroke) out.push([part.element, "-webkit-text-stroke-width", "0px"]);
  if (hasBgClip) {
    out.push(
      [part.element, "background-clip", "border-box"],
      [part.element, "-webkit-background-clip", "border-box"],
      [part.element, "background-image", "none"],
      [part.element, "background-color", "transparent"],
    );
  }
  return out;
}

/**
 * Picks a colour for text that can be read on what is behind it, its own if that will do. Text that
 * was easy to read in the mail as it was written stays easy to read.
 */
export function pickInk(part: MailPart, ink: string, textOpacity = 1): string {
  const { element, style, ground, opacity, isInLink, isOnPaint, backdrop } = part;
  const shownInk = effectiveInkText(element, style);
  if (isSvgTextOverShapes(element)) return shownInk;
  const own = readColour(shownInk);
  if (ground === undefined || own === undefined || own.alpha === 0) return shownInk;
  const preferInk = !isOnPaint && (isInLink || isPlainInk(own));
  if (preferInk && opacity >= 1 && textOpacity >= 1) return ink;
  const candidates = preferInk
    ? [ink, "rgb(0, 0, 0)", "rgb(255, 255, 255)"]
    : [shownInk, ink, "rgb(0, 0, 0)", "rgb(255, 255, 255)"];
  const surface: ContrastSurface = { ground, opacity, backdrop, textOpacity };
  return chooseBestInk(
    candidates,
    leastRequiredContrast(own, part, textOpacity),
    (colour) => measureVisibleContrast(colour, surface),
    ink,
  );
}

/** Normalizes underline decoration on links and atomic inline boxes inside links. */
export function changeLinkDecoration(
  element: HTMLElement,
  style: CSSStyleDeclaration,
  underline: string,
): Array<StyleChange> {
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

const SIDES = ["top", "right", "bottom", "left"];

/** Recolours plain-ink borders to match the host ink colour while preserving opacity. */
export function changeLines({ element, style }: MailPart, ink: string): Array<StyleChange> {
  if (style.borderStyle === "none" || style.display === "contents") return [];
  const inkColour = readColour(ink);
  return SIDES.flatMap((side): Array<StyleChange> => {
    const colour = readColour(style.getPropertyValue(`border-${side}-color`));
    if (colour === undefined || colour.alpha === 0 || !isPlainInk(colour)) return [];
    const next =
      colour.alpha < 1 && inkColour !== undefined
        ? `rgb(${inkColour.red} ${inkColour.green} ${inkColour.blue} / ${String(colour.alpha)})`
        : ink;
    return [[element, `border-${side}-color`, next]];
  });
}
