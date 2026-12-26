import { type Colour, isWhite, layOver, readColour, WHITE } from "./mailColour.ts";
import { effectiveInkText, pickInk, pickShadowOnlyPseudoInk, type StyleChange } from "./mailInk.ts";
import type { MailPart } from "./mailParts.ts";
import { hasInsetShadow } from "./mailShadow.ts";

function pseudoSurface(
  style: CSSStyleDeclaration,
  part: MailPart,
): { readonly painted: boolean; readonly stripWhite: boolean; readonly part: MailPart } {
  if (style.backgroundImage !== "none" || hasInsetShadow(style)) {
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

function resolvePseudoInk(
  surface: ReturnType<typeof pseudoSurface>,
  part: MailPart,
  opts: { readonly own: Colour; readonly ownOpacity: number; readonly ink: string },
): { readonly picked: string; readonly clearShadow: boolean } | null {
  const { own, ownOpacity, ink } = opts;
  if (own.alpha === 0) {
    const targetPart =
      surface.painted && ownOpacity < 1
        ? {
            ...surface.part,
            opacity: part.opacity * ownOpacity,
            backdrop: combineFadeBackdrop(part.ground, part.backdrop, part.opacity, ownOpacity),
            paperBackdrop: combineFadeBackdrop(
              part.paper,
              part.paperBackdrop,
              part.opacity,
              ownOpacity,
            ),
          }
        : surface.part;
    const picked = pickShadowOnlyPseudoInk(targetPart, ink, surface.painted ? 1 : ownOpacity);
    return picked === null ? null : { picked, clearShadow: true };
  }
  return { picked: pickPseudoInk(surface, part, ownOpacity, ink), clearShadow: false };
}

function applyTypoPseudo(
  part: MailPart,
  style: CSSStyleDeclaration,
  surface: ReturnType<typeof pseudoSurface>,
  spec: {
    readonly key: string;
    readonly bgKey: string;
    readonly shadowKey: string;
    readonly cssVar: string;
    readonly ink: string;
  },
): StyleChange | null {
  const own = readColour(effectiveInkText(part.element, style));
  const ownOpacity = Number(style.opacity);
  if (own === undefined || ownOpacity <= 0) return null;
  const resolved = resolvePseudoInk(surface, part, { own, ownOpacity, ink: spec.ink });
  if (resolved === null) return null;
  if (surface.stripWhite) part.element.dataset[spec.bgKey] = "1";
  if (resolved.clearShadow) part.element.dataset[spec.shadowKey] = "1";
  part.element.dataset[spec.key] = "1";
  return [part.element, spec.cssVar, resolved.picked];
}

/** Ensures `::first-letter` and `::first-line` keep readable contrast in plain mode. */
export function changeTypoPseudos(
  view: Window,
  part: MailPart,
  targets: { readonly firstLetter: boolean; readonly firstLine: boolean },
  ink: string,
): Array<StyleChange> {
  if (part.opacity <= 0) return [];
  const changes: Array<StyleChange> = [];
  let letterBase = part;
  if (targets.firstLine) {
    const lineStyle = view.getComputedStyle(part.element, "::first-line");
    const lineSurface = pseudoSurface(lineStyle, part);
    if (lineSurface.painted) letterBase = { ...lineSurface.part, style: part.style };
    const hit = applyTypoPseudo(part, lineStyle, lineSurface, {
      key: "plainFirstLine",
      bgKey: "plainFirstLineBg",
      shadowKey: "plainFirstLineShadow",
      cssVar: "--airdust-first-line-ink",
      ink,
    });
    if (hit !== null) changes.push(hit);
  }
  if (targets.firstLetter) {
    const letterStyle = view.getComputedStyle(part.element, "::first-letter");
    const letterSurface = pseudoSurface(letterStyle, letterBase);
    const hit = applyTypoPseudo(letterBase, letterStyle, letterSurface, {
      key: "plainFirstLetter",
      bgKey: "plainFirstLetterBg",
      shadowKey: "plainFirstLetterShadow",
      cssVar: "--airdust-first-letter-ink",
      ink,
    });
    if (hit !== null) changes.push(hit);
  }
  return changes;
}

/** Ensures `::before` and `::after` pseudo-elements keep readable contrast in plain mode. */
export function changePseudos(
  view: Window,
  part: MailPart,
  ink: string,
): { readonly changes: Array<StyleChange>; readonly hasUnpainted: boolean } {
  const changes: Array<StyleChange> = [];
  let hasUnpainted = false;
  for (const [pseudo, key, bgKey, shadowKey, cssVar] of [
    ["::before", "plainBefore", "plainBeforeBg", "plainBeforeShadow", "--airdust-before-ink"],
    ["::after", "plainAfter", "plainAfterBg", "plainAfterShadow", "--airdust-after-ink"],
  ] as const) {
    const style = view.getComputedStyle(part.element, pseudo);
    if (style.content === "none" || style.content === "") continue;
    const own = readColour(effectiveInkText(part.element, style));
    const ownOpacity = Number(style.opacity);
    if (own === undefined || ownOpacity <= 0 || part.opacity <= 0) continue;
    const surface = pseudoSurface(style, part);
    const resolved = resolvePseudoInk(surface, part, { own, ownOpacity, ink });
    if (resolved === null) continue;
    if (!surface.painted) hasUnpainted = true;
    if (surface.stripWhite) part.element.dataset[bgKey] = "1";
    if (resolved.clearShadow) part.element.dataset[shadowKey] = "1";
    part.element.dataset[key] = "1";
    changes.push([part.element, cssVar, resolved.picked]);
  }
  return { changes, hasUnpainted };
}

const DEFAULT_MARKER_FONT = 15;

/** Context shared when resolving list-marker contrast against enclosing painted boxes. */
export interface MarkerContext {
  readonly byElement: ReadonlyMap<Element | null, MailPart>;
  readonly page: Colour;
}

function markerInsetPx(markerStyle: CSSStyleDeclaration): number {
  const fontSize = Number.parseFloat(markerStyle.fontSize);
  const base = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : DEFAULT_MARKER_FONT;
  return Math.max(4, Math.round(base * 0.75));
}

function findMarkerSurface(
  part: MailPart,
  markerStyle: CSSStyleDeclaration,
  context: MarkerContext,
): MailPart {
  if (part.style.listStylePosition === "inside") return part;
  const liRect = part.element.getBoundingClientRect();
  const isRtl = part.style.direction === "rtl";
  const neededInset = markerInsetPx(markerStyle);
  for (let cur = part.element.parentElement; cur !== null; cur = cur.parentElement) {
    const ancestor = context.byElement.get(cur);
    if (ancestor === undefined || ancestor.style.display === "contents") continue;
    const rect = cur.getBoundingClientRect();
    const inset = isRtl ? rect.right - liRect.right : liRect.left - rect.left;
    if (inset >= neededInset) return ancestor;
  }
  return {
    ...part,
    isOnPaint: false,
    isColouredPaint: false,
    ground: context.page,
    paper: WHITE,
    opacity: 1,
    backdrop: undefined,
    paperBackdrop: undefined,
  };
}

/** Ensures `::marker` on list items keeps readable contrast in plain mode. */
export function changeMarker(
  view: Window,
  part: MailPart,
  context: MarkerContext,
  ink: string,
): Array<StyleChange> {
  if (part.style.display !== "list-item" || part.opacity <= 0) return [];
  const style = view.getComputedStyle(part.element, "::marker");
  const own = readColour(style.color);
  const markerOpacity = Number(style.opacity);
  const ownOpacity = Number.isFinite(markerOpacity) ? markerOpacity : 1;
  if (own === undefined || own.alpha === 0 || ownOpacity <= 0) return [];
  const surface = findMarkerSurface(part, style, context);
  const inheritedFade = surface.opacity > 0 ? Math.min(1, part.opacity / surface.opacity) : 1;
  const extraOpacity = inheritedFade * ownOpacity;
  const picked = pickInk({ ...surface, element: part.element, style }, ink, extraOpacity);
  part.element.dataset["plainMarker"] = "1";
  return [[part.element, "--airdust-marker-ink", picked]];
}
