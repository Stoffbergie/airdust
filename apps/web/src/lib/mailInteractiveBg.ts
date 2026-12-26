import { readColour } from "./mailColour.ts";
import { type BgVarConsumers } from "./mailInteractiveVars.ts";
import { hasInsetShadow, hasInsetShadowValue } from "./mailShadow.ts";

export { type BgVarConsumers, collectBackgroundCustomProps } from "./mailInteractiveVars.ts";

const CLEAR_BG_COLORS = new Set([
  "",
  "transparent",
  "rgba(0, 0, 0, 0)",
  "initial",
  "unset",
  "inherit",
]);
const CLEAR_BG_IMAGES = new Set(["", "none", "initial", "unset", "inherit"]);

export interface BgDeclFlags {
  readonly paint: boolean;
  readonly clearBg: boolean;
  readonly clearImg: boolean;
  readonly shadow: boolean;
  readonly opacityReveal: boolean;
  readonly showDisplay: boolean;
  readonly showVisibility: boolean;
  readonly bgMove: boolean;
  readonly animNames: string;
  readonly varNames: ReadonlyArray<string>;
}

export interface MatchTarget {
  readonly pseudo: string | null;
  readonly flags: BgDeclFlags;
  readonly ruleStyle: CSSStyleDeclaration | null;
}

function hasPendingPaintBg(bg: string, bgCol: string, bgImg: string): boolean {
  return bg !== "" && bgCol === "" && bgImg === "" && !CLEAR_BG_COLORS.has(bg) && bg !== "none";
}

function declaresOpacityReveal(style: CSSStyleDeclaration): boolean {
  const raw = style.opacity.trim();
  if (raw === "") return false;
  if (/\b(?:var|calc|min|max|clamp)\(/i.test(raw)) return true;
  const num = Number.parseFloat(raw);
  return Number.isFinite(num) && num > 0;
}

function declaresBgMove(style: CSSStyleDeclaration): boolean {
  return (
    style.getPropertyValue("background-position").trim() !== "" ||
    style.getPropertyValue("background-position-x").trim() !== "" ||
    style.getPropertyValue("background-position-y").trim() !== "" ||
    style.getPropertyValue("background-size").trim() !== ""
  );
}

function collectSetVarNames(
  style: CSSStyleDeclaration,
  bgVars: BgVarConsumers,
): ReadonlyArray<string> {
  const out: Array<string> = [];
  for (const name of bgVars.keys()) {
    if (style.getPropertyValue(name).trim() !== "") out.push(name);
  }
  return out;
}

function readDeclaredAnimNames(style: CSSStyleDeclaration): string {
  const raw = style.animationName.trim();
  return raw !== "" && raw.toLowerCase() !== "none" ? raw : "";
}

function declaresShowDisplay(style: CSSStyleDeclaration): boolean {
  const disp = style.display.trim().toLowerCase();
  return disp !== "" && disp !== "none";
}

function declaresShowVisibility(style: CSSStyleDeclaration): boolean {
  return style.visibility.trim().toLowerCase() === "visible";
}

function isNonPaintRelevant(flags: BgDeclFlags): boolean {
  return (
    flags.clearBg ||
    flags.clearImg ||
    flags.shadow ||
    flags.opacityReveal ||
    flags.showDisplay ||
    flags.showVisibility ||
    flags.bgMove ||
    flags.animNames !== "" ||
    flags.varNames.length > 0
  );
}

/** Classifies whether an interactive style declaration paints, clears, or shadows a background. */
export function classifyBackgroundDecl(
  style: CSSStyleDeclaration,
  bgVars: BgVarConsumers,
): BgDeclFlags | null {
  const bg = style.background.trim().toLowerCase();
  const bgCol = style.backgroundColor.trim().toLowerCase();
  const bgImg = style.backgroundImage.trim().toLowerCase();
  const varNames = collectSetVarNames(style, bgVars);
  const animNames = readDeclaredAnimNames(style);
  if (
    !CLEAR_BG_COLORS.has(bgCol) ||
    !CLEAR_BG_IMAGES.has(bgImg) ||
    hasPendingPaintBg(bg, bgCol, bgImg)
  ) {
    return {
      paint: true,
      clearBg: false,
      clearImg: false,
      shadow: false,
      opacityReveal: false,
      showDisplay: false,
      showVisibility: false,
      bgMove: false,
      animNames,
      varNames,
    };
  }
  const flags: BgDeclFlags = {
    paint: false,
    clearBg: bg !== "" || bgCol !== "",
    clearImg: bg !== "" || bgImg !== "",
    shadow: style.boxShadow.trim() !== "",
    opacityReveal: declaresOpacityReveal(style),
    showDisplay: declaresShowDisplay(style),
    showVisibility: declaresShowVisibility(style),
    bgMove: declaresBgMove(style),
    animNames,
    varNames,
  };
  return isNonPaintRelevant(flags) ? flags : null;
}

function isGeneratedContentValue(raw: string): boolean {
  const value = raw.trim().toLowerCase();
  return value !== "" && value !== "none" && value !== "normal";
}

/** Whether `pseudo` on `el` generates a box either via `ruleStyle` or resting computed style. */
export function pseudoGeneratesBox(
  el: Element,
  pseudo: string | null,
  ruleStyle: CSSStyleDeclaration | null,
  view: Window,
): boolean {
  if (pseudo !== "::before" && pseudo !== "::after") return true;
  if (ruleStyle !== null && isGeneratedContentValue(ruleStyle.content)) return true;
  return isGeneratedContentValue(view.getComputedStyle(el, pseudo).content);
}

function findVarClose(text: string, openParen: number): number {
  let depth = 0;
  for (let i = openParen; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function expandVarCall(
  body: string,
  ruleStyle: CSSStyleDeclaration,
  resting: CSSStyleDeclaration,
): string | null {
  const comma = body.indexOf(",");
  const name = (comma === -1 ? body : body.slice(0, comma)).trim();
  const fallback = comma === -1 ? "" : body.slice(comma + 1).trim();
  const value = ruleStyle.getPropertyValue(name).trim() || resting.getPropertyValue(name).trim();
  if (value !== "") return value;
  return fallback !== "" ? fallback : null;
}

function resolveShadowVars(
  raw: string,
  ruleStyle: CSSStyleDeclaration,
  resting: CSSStyleDeclaration,
): string | null {
  let current = raw;
  for (let pass = 0; pass < 4 && /\bvar\(/i.test(current); pass += 1) {
    const match = /\bvar\(/i.exec(current);
    if (match === null) break;
    const open = match.index + match[0].length - 1;
    const close = findVarClose(current, open);
    if (close === -1) return null;
    const replacement = expandVarCall(current.slice(open + 1, close), ruleStyle, resting);
    if (replacement === null) return null;
    current = `${current.slice(0, match.index)}${replacement}${current.slice(close + 1)}`;
  }
  return /\bvar\(/i.test(current) ? null : current;
}

function hasClearableTargetBackground(
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
  kind: "clear-bg" | "clear-img" | "clear-shadow",
): boolean {
  if (kind === "clear-img") return resting.backgroundImage !== "none";
  if (kind === "clear-shadow") return hasInsetShadow(resting, targetEl, "hover");
  const colour = readColour(resting.backgroundColor);
  return colour !== undefined && colour.alpha > 0;
}

function varAffectsElement(el: Element, consumers: ReadonlySet<Element> | undefined): boolean {
  if (consumers === undefined) return false;
  for (const consumer of consumers) {
    if (consumer === el || el.contains(consumer)) return true;
  }
  return false;
}

function matchesShadowSwap(
  el: Element,
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
  ruleStyle: CSSStyleDeclaration | null,
): boolean {
  if (ruleStyle === null) return false;
  const resolved = resolveShadowVars(ruleStyle.boxShadow, ruleStyle, resting);
  if (resolved === null) return true;
  const effectiveColor = ruleStyle.color.trim() !== "" ? ruleStyle.color : resting.color;
  return (
    hasInsetShadowValue(resolved, el, "hover", effectiveColor) ||
    hasClearableTargetBackground(resting, targetEl, "clear-shadow")
  );
}

/** Whether `resting` has a visible background color, image, or inset shadow. */
export function hasRestingPaintedSurface(
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
): boolean {
  if (resting.backgroundImage !== "none" || hasInsetShadow(resting, targetEl, "hover")) {
    return true;
  }
  const colour = readColour(resting.backgroundColor);
  return colour !== undefined && colour.alpha > 0;
}

function revealsHiddenPseudoSurface(
  resting: CSSStyleDeclaration,
  pseudo: string | null,
  flags: BgDeclFlags,
): boolean {
  if (pseudo !== "::before" && pseudo !== "::after") return false;
  const hiddenDisp = resting.display === "none";
  const hiddenVis = resting.visibility === "hidden" || resting.visibility === "collapse";
  if (!hiddenDisp && !hiddenVis) return false;
  if (hiddenDisp && !flags.showDisplay) return false;
  if (hiddenVis && !flags.showVisibility) return false;
  if (Number(resting.opacity) <= 0 && !flags.opacityReveal) return false;
  return hasRestingPaintedSurface(resting, undefined);
}

function matchesRestingSurfaceChange(
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
  flags: BgDeclFlags,
  pseudo: string | null,
): boolean {
  if (flags.clearBg && hasClearableTargetBackground(resting, targetEl, "clear-bg")) return true;
  if (flags.clearImg && hasClearableTargetBackground(resting, targetEl, "clear-img")) return true;
  if (flags.bgMove && resting.backgroundImage !== "none") return true;
  if (flags.opacityReveal && Number(resting.opacity) < 0.95) {
    return hasRestingPaintedSurface(resting, targetEl);
  }
  return revealsHiddenPseudoSurface(resting, pseudo, flags);
}

/** Whether an interactive rule target actually paints or clears a visible background on `el`. */
export function matchesPaintSwap(
  el: Element,
  target: MatchTarget,
  view: Window,
  bgVars: BgVarConsumers,
): boolean {
  const { flags, pseudo, ruleStyle } = target;
  if (!pseudoGeneratesBox(el, pseudo, ruleStyle, view)) return false;
  if (flags.varNames.some((name) => varAffectsElement(el, bgVars.get(name)))) return true;
  if (el === el.ownerDocument.documentElement) return false;
  if (flags.paint) return true;
  const resting = pseudo === null ? view.getComputedStyle(el) : view.getComputedStyle(el, pseudo);
  const targetEl = pseudo === null ? el : undefined;
  if (matchesRestingSurfaceChange(resting, targetEl, flags, pseudo)) return true;
  return flags.shadow && matchesShadowSwap(el, resting, targetEl, ruleStyle);
}
