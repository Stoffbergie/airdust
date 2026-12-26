import { insetCoversText } from "./mailBgImage.ts";
import { readColour } from "./mailColour.ts";
import { splitSelectorList } from "./mailCssRules.ts";

export { hasCoveringBackgroundImage } from "./mailBgImage.ts";

const INSET_SHADOW_RE = /\binset\b/i;
const TRANSPARENT_TOKEN_RE = /\btransparent\b|#(?:[\da-f]{3}0|[\da-f]{6}00)\b/i;
const RGB_FUNC_RE = /rgba?\([^)]+\)/gi;
const ZERO_ALPHA_FUNC_RE =
  /\b(?:hsla?|oklch|oklab|lch|lab|hwb|color)\([^)]*(?:,|\/)\s*0(?:\.0+)?%?\s*\)/i;

const COMPOSITE_START_RE = /^(?:color-mix|light-dark)\(/i;
const DYNAMIC_COLOR_RE = /\b(?:var\(|currentcolor\b)/i;

function findBalancedEnd(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractCompositeColorExpr(layer: string): string | null {
  let depth = 0;
  for (let i = 0; i < layer.length; i += 1) {
    const ch = layer[i];
    if (depth === 0 && (i === 0 || !/[\w-]/.test(layer[i - 1] ?? ""))) {
      const hit = COMPOSITE_START_RE.exec(layer.slice(i));
      if (hit !== null) {
        const end = findBalancedEnd(layer, i + hit[0].length - 1);
        return end === -1 ? null : layer.slice(i, end + 1);
      }
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
  }
  return null;
}

function resolveCompositeAlpha(expr: string, element: Element | undefined): number | null {
  if (element === undefined || DYNAMIC_COLOR_RE.test(expr)) return null;
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  const host = doc.body ?? doc.documentElement;
  if (view === null || host === null) return null;
  const probe = doc.createElement("span");
  probe.style.setProperty("display", "none", "important");
  probe.style.setProperty("color-scheme", view.getComputedStyle(element).colorScheme, "important");
  probe.style.setProperty("color", expr, "important");
  if (probe.style.getPropertyValue("color") === "") return null;
  try {
    host.append(probe);
    return readColour(view.getComputedStyle(probe).color)?.alpha ?? null;
  } finally {
    probe.remove();
  }
}

function isTransparentShadowLayer(layer: string, element: Element | undefined): boolean {
  if (TRANSPARENT_TOKEN_RE.test(stripParens(layer))) return true;
  const composite = extractCompositeColorExpr(layer);
  if (composite !== null) {
    const alpha = resolveCompositeAlpha(composite, element);
    return alpha !== null && alpha === 0;
  }
  if (ZERO_ALPHA_FUNC_RE.test(layer)) return true;
  for (const hit of layer.match(RGB_FUNC_RE) ?? []) {
    const colour = readColour(hit);
    if (colour !== undefined && colour.alpha === 0) return true;
  }
  return false;
}
const CSS_LENGTH_TOKEN_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)(px|em|rem|pt|pc|in|cm|mm|ch|ex)?$/i;
const ABSOLUTE_UNIT_PX: Readonly<Record<string, number>> = {
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

function stripParens(text: string): string {
  let out = "";
  let depth = 0;
  for (const ch of text) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
    if (ch === "(" || ch === ")") out += " ";
  }
  return out;
}

function lengthToPx(token: string, elFontPx: number, rootFontPx: number): number | null {
  const match = CSS_LENGTH_TOKEN_RE.exec(token);
  if (match === null) return null;
  const num = Number.parseFloat(token);
  const unit = match[1]?.toLowerCase() ?? "";
  if (unit === "") return num === 0 ? 0 : null;
  const fixed = ABSOLUTE_UNIT_PX[unit];
  if (fixed !== undefined) return num * fixed;
  if (unit === "em") return num * elFontPx;
  if (unit === "rem") return num * rootFontPx;
  return num * elFontPx * 0.5;
}

function parseShadowLengths(layer: string, elFontPx: number, rootFontPx: number): Array<number> {
  const lengths: Array<number> = [];
  for (const token of stripParens(layer).trim().split(/\s+/)) {
    const px = lengthToPx(token, elFontPx, rootFontPx);
    if (px !== null) lengths.push(px);
  }
  return lengths;
}

export type InsetShadowMode = "fill" | "hover";

interface BoxDims {
  readonly width: number;
  readonly height: number;
}

const MATH_FUNC_START_RE = /^(?:calc|min|max|clamp)\(/i;

function hasTopLevelMathFunc(layer: string): boolean {
  let depth = 0;
  for (let i = 0; i < layer.length; i += 1) {
    const ch = layer[i];
    if (depth === 0 && (i === 0 || !/[\w-]/.test(layer[i - 1] ?? ""))) {
      if (MATH_FUNC_START_RE.test(layer.slice(i))) return true;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
  }
  return false;
}

function fillsSingleRect(lengths: ReadonlyArray<number>, rect: BoxDims): boolean {
  const [rawX = 0, rawY = 0, blur = 0, spread = 0] = lengths;
  const minDim = Math.min(rect.width, rect.height);
  if (minDim <= 0) return false;
  const minHalf = minDim / 2;
  if (spread >= minHalf || spread + blur * 0.5 >= minHalf) return true;
  return (
    (rawX !== 0 && Math.abs(rawX) + spread >= rect.width / 2) ||
    (rawY !== 0 && Math.abs(rawY) + spread >= rect.height / 2)
  );
}

function fillsAllBoxes(lengths: ReadonlyArray<number>, boxes: ReadonlyArray<BoxDims>): boolean {
  return boxes.length > 0 && boxes.every((box) => fillsSingleRect(lengths, box));
}

function readElementBoxes(element: Element | undefined): ReadonlyArray<BoxDims> {
  if (element === undefined) return [];
  const fragments = [...element.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  if (fragments.length > 0) return fragments;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? [rect] : [];
}

const VOID_TAGS = new Set([
  "AREA",
  "BASE",
  "BR",
  "COL",
  "EMBED",
  "HR",
  "IMG",
  "INPUT",
  "LINK",
  "META",
  "PARAM",
  "SOURCE",
  "TRACK",
  "WBR",
]);

function resolveComputedShadow(
  boxShadow: string,
  element: Element | undefined,
  ruleColor?: string,
): string | null {
  if (element === undefined) return null;
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  const isVoid = VOID_TAGS.has(element.tagName.toUpperCase());
  const host = isVoid ? (element.parentElement ?? doc.body ?? doc.documentElement) : element;
  if (view === null || host === null) return null;
  const probe = doc.createElement("span");
  const targetStyle = view.getComputedStyle(element);
  const color = ruleColor !== undefined && ruleColor.trim() !== "" ? ruleColor : targetStyle.color;
  probe.style.setProperty("display", "none", "important");
  probe.style.setProperty("font-size", targetStyle.fontSize, "important");
  probe.style.setProperty("color-scheme", targetStyle.colorScheme, "important");
  probe.style.setProperty("color", color, "important");
  probe.style.setProperty("box-shadow", boxShadow, "important");
  if (probe.style.getPropertyValue("box-shadow") === "") return null;
  try {
    host.append(probe);
    const resolved = view.getComputedStyle(probe).boxShadow;
    if (resolved === "none" && /\bvar\(/i.test(boxShadow)) return null;
    return resolved;
  } finally {
    probe.remove();
  }
}

function isDynamicHoverLayer(layer: string, mode: InsetShadowMode): boolean {
  return mode === "hover" && (hasTopLevelMathFunc(layer) || /\bvar\(/i.test(layer));
}

function isInsetFillLayer(
  layer: string,
  ctx: {
    readonly boxes: ReadonlyArray<BoxDims>;
    readonly elFontPx: number;
    readonly rootFontPx: number;
    readonly element: Element | undefined;
    readonly mode: InsetShadowMode;
  },
): boolean {
  if (!INSET_SHADOW_RE.test(layer) || isTransparentShadowLayer(layer, ctx.element)) return false;
  if (isDynamicHoverLayer(layer, ctx.mode)) return true;
  const lengths = parseShadowLengths(layer, ctx.elFontPx, ctx.rootFontPx);
  if (ctx.mode === "fill" && ctx.boxes.length > 0) {
    return fillsAllBoxes(lengths, ctx.boxes) || insetCoversText(lengths, ctx.element);
  }
  const [rawX = 0, rawY = 0, blur = 0, spread = 0] = lengths;
  return (
    spread >= 8 ||
    fillsAllBoxes(lengths, ctx.boxes) ||
    blur >= 16 ||
    Math.abs(rawX) >= 16 ||
    Math.abs(rawY) >= 16
  );
}

function readFontPx(view: Window | null, el: Element | undefined): number {
  if (view === null || el === undefined) return 16;
  const px = Number.parseFloat(view.getComputedStyle(el).fontSize);
  return Number.isFinite(px) && px > 0 ? px : 16;
}

/** Whether a `box-shadow` value string paints behind text via an `inset` shadow fill. */
export function hasInsetShadowValue(
  boxShadow: string,
  element?: Element,
  mode: InsetShadowMode = "fill",
  ruleColor?: string,
): boolean {
  if (boxShadow === "none" || boxShadow === "") return false;
  const needsProbe =
    mode === "hover" &&
    (hasTopLevelMathFunc(boxShadow) || /\b(?:var\(|currentcolor\b)/i.test(boxShadow));
  const effective = needsProbe
    ? (resolveComputedShadow(boxShadow, element, ruleColor) ?? boxShadow)
    : boxShadow;
  if (!INSET_SHADOW_RE.test(effective)) return false;
  const boxes = readElementBoxes(element);
  const view = element?.ownerDocument.defaultView ?? null;
  const elFontPx = readFontPx(view, element);
  const rootFontPx = readFontPx(view, element?.ownerDocument.documentElement);
  const ctx = { boxes, elFontPx, rootFontPx, element, mode };
  return splitSelectorList(effective).some((layer) => isInsetFillLayer(layer, ctx));
}

/** Whether `box-shadow` paints behind text via a wide `inset` shadow fill. */
export function hasInsetShadow(
  style: CSSStyleDeclaration,
  element?: Element,
  mode: InsetShadowMode = "fill",
): boolean {
  return hasInsetShadowValue(style.boxShadow, element, mode);
}
