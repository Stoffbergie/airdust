import { readColour } from "./mailColour.ts";
import { isGroupingRule, isMediaRule, isSupportsRule, supportsCondition } from "./mailCssRules.ts";
import {
  type BgVarConsumers,
  classifyBackgroundDecl,
  hasRestingPaintedSurface,
} from "./mailInteractiveBg.ts";
import { hasInsetShadow, hasInsetShadowValue } from "./mailShadow.ts";

interface KeyframeInsetShadow {
  readonly shadow: string;
  readonly color: string;
}

export interface KeyframeKind {
  readonly paint: boolean;
  readonly clearBg: boolean;
  readonly clearImg: boolean;
  readonly clearShadow: boolean;
  readonly opacity: boolean;
  readonly bgMove: boolean;
  readonly insetShadows: ReadonlyArray<KeyframeInsetShadow>;
}

function isInsetShadowDecl(shadow: string): boolean {
  return (
    shadow !== "" && shadow !== "none" && (/\bvar\(/i.test(shadow) || /\binset\b/i.test(shadow))
  );
}

function recordKeyframeShadow(
  style: CSSStyleDeclaration,
  insetShadows: Array<KeyframeInsetShadow>,
): boolean {
  const shadow = style.boxShadow.trim();
  if (isInsetShadowDecl(shadow)) {
    insetShadows.push({ shadow, color: style.color.trim() });
    return false;
  }
  return shadow !== "";
}

function readKeyframeKind(rule: CSSKeyframesRule, bgVars: BgVarConsumers): KeyframeKind {
  let paint = false;
  let clearBg = false;
  let clearImg = false;
  let clearShadow = false;
  let opacity = false;
  let bgMove = false;
  const insetShadows: Array<KeyframeInsetShadow> = [];
  for (const frame of rule.cssRules) {
    const style = (frame as CSSKeyframeRule).style;
    if (style === undefined) continue;
    const flags = classifyBackgroundDecl(style, bgVars);
    if (flags === null) continue;
    paint = paint || flags.paint || flags.varNames.length > 0;
    clearBg = clearBg || flags.clearBg;
    clearImg = clearImg || flags.clearImg;
    opacity = opacity || flags.opacityReveal;
    bgMove = bgMove || flags.bgMove;
    if (flags.shadow && recordKeyframeShadow(style, insetShadows)) clearShadow = true;
  }
  return { paint, clearBg, clearImg, clearShadow, opacity, bgMove, insetShadows };
}

function mergeKeyframeKind(prev: KeyframeKind | undefined, next: KeyframeKind): KeyframeKind {
  if (prev === undefined) return next;
  return {
    paint: prev.paint || next.paint,
    clearBg: prev.clearBg || next.clearBg,
    clearImg: prev.clearImg || next.clearImg,
    clearShadow: prev.clearShadow || next.clearShadow,
    opacity: prev.opacity || next.opacity,
    bgMove: prev.bgMove || next.bgMove,
    insetShadows: [...prev.insetShadows, ...next.insetShadows],
  };
}

function isGroupRuleActive(rule: CSSGroupingRule, view: Window): boolean {
  if (isMediaRule(rule) && !view.matchMedia(rule.media.mediaText).matches) return false;
  return !isSupportsRule(rule) || supportsCondition(rule.conditionText);
}

function collectAnimatedKeyframes(
  rules: CSSRuleList,
  view: Window,
  bgVars: BgVarConsumers,
  out: Map<string, KeyframeKind>,
): void {
  for (const rule of rules) {
    if (rule.type === 7) {
      const kf = rule as CSSKeyframesRule;
      if (kf.name !== "")
        out.set(kf.name, mergeKeyframeKind(out.get(kf.name), readKeyframeKind(kf, bgVars)));
    } else if (isGroupingRule(rule) && isGroupRuleActive(rule, view)) {
      collectAnimatedKeyframes(rule.cssRules, view, bgVars, out);
    }
  }
}

function unescapeCssName(token: string): string {
  const trimmed = token.trim();
  const isQuoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"));
  const inner = isQuoted ? trimmed.slice(1, -1) : trimmed;
  return inner.replace(/\\([0-9a-f]{1,6}\s?|.)/gi, (_m, seq: string) => {
    if (/^[0-9a-f]/i.test(seq)) {
      const code = Number.parseInt(seq, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    }
    return seq;
  });
}

function splitAnimationNames(raw: string): Array<string> {
  const names: Array<string> = [];
  let quote = "";
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "\\") {
      i += 1;
    } else if (quote !== "") {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ",") {
      names.push(unescapeCssName(raw.slice(start, i)));
      start = i + 1;
    }
  }
  names.push(unescapeCssName(raw.slice(start)));
  return names;
}

function hasVisibleChain(el: Element, view: Window): boolean {
  for (let cur: Element | null = el; cur !== null; cur = cur.parentElement) {
    if (view.getComputedStyle(cur).display === "none") return false;
  }
  return true;
}

function insetShadowMatchesTarget(
  entry: KeyframeInsetShadow,
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
): boolean {
  const color = entry.color !== "" ? entry.color : resting.color;
  if (hasInsetShadowValue(entry.shadow, targetEl, "hover", color)) return true;
  return targetEl !== undefined && hasInsetShadowValue(entry.shadow, targetEl, "fill", color);
}

function clearsRestingPaint(
  kind: KeyframeKind,
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
): boolean {
  if (kind.clearBg) {
    const c = readColour(resting.backgroundColor);
    if (c !== undefined && c.alpha > 0) return true;
  }
  if ((kind.clearImg || kind.bgMove) && resting.backgroundImage !== "none") return true;
  return (
    (kind.clearShadow || kind.insetShadows.length > 0) && hasInsetShadow(resting, targetEl, "hover")
  );
}

function kindMatchesRestingStyle(
  kind: KeyframeKind,
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
): boolean {
  if (kind.paint) return true;
  if (kind.insetShadows.some((entry) => insetShadowMatchesTarget(entry, resting, targetEl))) {
    return true;
  }
  if (clearsRestingPaint(kind, resting, targetEl)) return true;
  return kind.opacity && hasRestingPaintedSurface(resting, targetEl);
}

/** Whether any animation name in `rawNames` changes a painted surface on `resting`. */
export function animationNamesMatchPaint(
  rawNames: string,
  resting: CSSStyleDeclaration,
  targetEl: Element | undefined,
  frames: ReadonlyMap<string, KeyframeKind>,
): boolean {
  if (rawNames === "" || rawNames === "none" || frames.size === 0) return false;
  for (const name of splitAnimationNames(rawNames)) {
    const kind = frames.get(name);
    if (kind !== undefined && kindMatchesRestingStyle(kind, resting, targetEl)) return true;
  }
  return false;
}

function styleHasAnimatedPaint(
  style: CSSStyleDeclaration,
  targetEl: Element | undefined,
  frames: ReadonlyMap<string, KeyframeKind>,
): boolean {
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.visibility === "collapse"
  ) {
    return false;
  }
  return animationNamesMatchPaint(style.animationName, style, targetEl, frames);
}

function elementOrPseudoAnimated(
  el: Element,
  view: Window,
  frames: ReadonlyMap<string, KeyframeKind>,
): boolean {
  if (!hasVisibleChain(el, view)) return false;
  if (styleHasAnimatedPaint(view.getComputedStyle(el), el, frames)) return true;
  for (const pseudo of ["::before", "::after"] as const) {
    const pStyle = view.getComputedStyle(el, pseudo);
    if (pStyle.content === "none" || pStyle.content === "") continue;
    if (styleHasAnimatedPaint(pStyle, undefined, frames)) return true;
  }
  return false;
}

/** Collects active `@keyframes` definitions conservatively merging duplicate names. */
export function collectActiveKeyframes(
  doc: Document,
  view: Window,
  bgVars: BgVarConsumers,
): ReadonlyMap<string, KeyframeKind> {
  const out = new Map<string, KeyframeKind>();
  for (const sheet of doc.styleSheets) {
    if (sheet.disabled) continue;
    if (sheet.media.length > 0 && !view.matchMedia(sheet.media.mediaText).matches) continue;
    try {
      collectAnimatedKeyframes(sheet.cssRules, view, bgVars, out);
    } catch {
      continue;
    }
  }
  return out;
}

function hasAnyActiveKeyframe(frames: ReadonlyMap<string, KeyframeKind>): boolean {
  for (const k of frames.values()) {
    if (
      k.paint ||
      k.insetShadows.length > 0 ||
      k.clearBg ||
      k.clearImg ||
      k.clearShadow ||
      k.opacity ||
      k.bgMove
    ) {
      return true;
    }
  }
  return false;
}

/** Whether any visible element or pseudo runs an active `@keyframes` animation changing paint. */
export function hasActiveAnimatedBackground(
  doc: Document,
  view: Window,
  frames: ReadonlyMap<string, KeyframeKind>,
): boolean {
  if (!hasAnyActiveKeyframe(frames)) return false;
  for (const el of [doc.body, ...doc.body.querySelectorAll("*")]) {
    if (elementOrPseudoAnimated(el, view, frames)) return true;
  }
  return false;
}
