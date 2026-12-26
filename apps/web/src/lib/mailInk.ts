import {
  type Colour,
  type ContrastSurface,
  isPlainInk,
  isWhite,
  layOver,
  measureVisibleContrast,
  readColour,
  WHITE,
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

/**
 * Picks a colour for text that can be read on what is behind it, its own if that will do. Text that
 * was easy to read in the mail as it was written stays easy to read.
 */
export function pickInk(part: MailPart, ink: string, textOpacity = 1): string {
  const { element, style, ground, opacity, isInLink, isOnPaint, backdrop } = part;
  const shownInk = effectiveInkText(element, style);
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

function pseudoSurface(
  style: CSSStyleDeclaration,
  part: MailPart,
): { readonly painted: boolean; readonly stripWhite: boolean; readonly part: MailPart } {
  if (style.backgroundImage !== "none") {
    return {
      painted: true,
      stripWhite: false,
      part: { ...part, style, isOnPaint: true, ground: undefined, paper: undefined },
    };
  }
  const bg = readColour(style.backgroundColor);
  if (bg === undefined || bg.alpha === 0) {
    return { painted: false, stripWhite: false, part: { ...part, style } };
  }
  if (!part.isOnPaint && isWhite(layOver(bg, WHITE))) {
    return { painted: false, stripWhite: true, part: { ...part, style } };
  }
  const ground = bg.alpha === 1 ? bg : part.ground && layOver(bg, part.ground);
  const paper = bg.alpha === 1 ? bg : part.paper && layOver(bg, part.paper);
  return {
    painted: true,
    stripWhite: false,
    part: { ...part, style, isOnPaint: true, ground, paper },
  };
}

function combineFadeBackdrop(
  wrapperGround: Colour | undefined,
  wrapperBackdrop: Colour | undefined,
  wrapperOpacity: number,
  ownOpacity: number,
): Colour | undefined {
  if (wrapperOpacity >= 1 || wrapperBackdrop === undefined) return wrapperGround;
  if (wrapperGround === undefined) return wrapperBackdrop;
  const combined = wrapperOpacity * ownOpacity;
  const weight = (wrapperOpacity * (1 - ownOpacity)) / (1 - combined);
  return layOver({ ...wrapperGround, alpha: weight }, wrapperBackdrop);
}

function pickPseudoInk(
  surface: ReturnType<typeof pseudoSurface>,
  part: MailPart,
  ownOpacity: number,
  ink: string,
): string {
  if (!surface.painted) return pickInk(surface.part, ink, ownOpacity);
  if (ownOpacity >= 1) return pickInk(surface.part, ink, 1);
  const backdrop = combineFadeBackdrop(part.ground, part.backdrop, part.opacity, ownOpacity);
  const paperBackdrop = combineFadeBackdrop(
    part.paper,
    part.paperBackdrop,
    part.opacity,
    ownOpacity,
  );
  return pickInk(
    {
      ...surface.part,
      opacity: part.opacity * ownOpacity,
      backdrop,
      paperBackdrop,
    },
    ink,
    1,
  );
}

/** Ensures `::before` and `::after` pseudo-elements keep readable contrast in plain mode. */
export function changePseudos(
  view: Window,
  part: MailPart,
  ink: string,
): { readonly changes: Array<StyleChange>; readonly hasUnpainted: boolean } {
  const changes: Array<StyleChange> = [];
  let hasUnpainted = false;
  for (const [pseudo, key, bgKey, cssVar] of [
    ["::before", "plainBefore", "plainBeforeBg", "--airdust-before-ink"],
    ["::after", "plainAfter", "plainAfterBg", "--airdust-after-ink"],
  ] as const) {
    const style = view.getComputedStyle(part.element, pseudo);
    if (style.content === "none" || style.content === "") continue;
    const own = readColour(effectiveInkText(part.element, style));
    const ownOpacity = Number(style.opacity);
    if (own === undefined || own.alpha === 0 || ownOpacity <= 0 || part.opacity <= 0) continue;
    const surface = pseudoSurface(style, part);
    const picked = pickPseudoInk(surface, part, ownOpacity, ink);
    if (!surface.painted) hasUnpainted = true;
    if (surface.stripWhite) part.element.dataset[bgKey] = "1";
    part.element.dataset[key] = "1";
    changes.push([part.element, cssVar, picked]);
  }
  return { changes, hasUnpainted };
}

/** Ensures `::marker` on list items keeps readable contrast in plain mode. */
export function changeMarker(view: Window, part: MailPart, ink: string): Array<StyleChange> {
  if (part.style.display !== "list-item" || part.opacity <= 0) return [];
  const style = view.getComputedStyle(part.element, "::marker");
  const own = readColour(style.color);
  if (own === undefined || own.alpha === 0) return [];
  const picked = pickInk({ ...part, style }, ink);
  part.element.dataset["plainMarker"] = "1";
  return [[part.element, "--airdust-marker-ink", picked]];
}
