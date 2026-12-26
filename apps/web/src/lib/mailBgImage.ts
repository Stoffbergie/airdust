import { splitSelectorList } from "./mailCssRules.ts";

function numPx(raw: string): number {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

const BG_EDGE_RE = /^(left|right|top|bottom)\s+(-?[\d.]+)(px|%)$/;
const BG_CALC_RE = /^calc\(\s*(-?[\d.]+)%\s*([+-])\s*(-?[\d.]+)px\s*\)$/;
const BG_POS_RATIOS: Readonly<Record<string, number>> = {
  left: 0,
  top: 0,
  center: 0.5,
  right: 1,
  bottom: 1,
};

function resolveEdgeOrCalcOffset(pos: string, freeSpace: number): number | null {
  const edge = BG_EDGE_RE.exec(pos);
  if (edge !== null) {
    const val = Number.parseFloat(edge[2] ?? "");
    const px = edge[3] === "%" ? (val / 100) * freeSpace : val;
    return edge[1] === "right" || edge[1] === "bottom" ? freeSpace - px : px;
  }
  const calc = BG_CALC_RE.exec(pos);
  if (calc === null) return null;
  const pct = (Number.parseFloat(calc[1] ?? "") / 100) * freeSpace;
  const px = Number.parseFloat(calc[3] ?? "");
  return calc[2] === "-" ? pct - px : pct + px;
}

function resolveBgPositionOffset(pos: string, freeSpace: number): number | null {
  const ratio = BG_POS_RATIOS[pos];
  if (ratio !== undefined) return ratio * freeSpace;
  const complex = resolveEdgeOrCalcOffset(pos, freeSpace);
  if (complex !== null) return complex;
  if (pos.endsWith("%")) return (Number.parseFloat(pos) / 100) * freeSpace;
  if (pos.endsWith("px")) return Number.parseFloat(pos);
  return null;
}

function resolveBgAxis(
  posToken: string,
  sizeToken: string,
  originStart: number,
  originSpan: number,
): readonly [start: number, end: number] | null {
  let span: number;
  if (sizeToken.endsWith("px")) span = Number.parseFloat(sizeToken);
  else if (sizeToken.endsWith("%")) span = (Number.parseFloat(sizeToken) / 100) * originSpan;
  else return null;
  if (!Number.isFinite(span) || span <= 0) return null;
  const offset = resolveBgPositionOffset(posToken.trim().toLowerCase(), originSpan - span);
  if (offset === null || !Number.isFinite(offset)) return null;
  return [originStart + offset, originStart + offset + span];
}

const FIXED_CONTAIN_RE = /\b(?:paint|layout|strict|content)\b/;
const FIXED_WILL_CHANGE_RE =
  /\b(?:transform|filter|perspective|backdrop-filter|translate|rotate|scale)\b/;

const FIXED_BLOCK_PROPS = [
  "transform",
  "translate",
  "rotate",
  "scale",
  "filter",
  "perspective",
  "backdrop-filter",
] as const;

/** Whether `style` establishes a containing block for `position: fixed` descendants. */
export function createsFixedContainingBlock(style: CSSStyleDeclaration): boolean {
  for (const prop of FIXED_BLOCK_PROPS) {
    const val = style.getPropertyValue(prop).trim();
    if (val !== "" && val !== "none") return true;
  }
  return FIXED_CONTAIN_RE.test(style.contain) || FIXED_WILL_CHANGE_RE.test(style.willChange);
}

function hasFixedContainingAncestor(element: Element, view: Window | null): boolean {
  if (view === null) return false;
  for (let cur: Element | null = element; cur !== null; cur = cur.parentElement) {
    if (createsFixedContainingBlock(view.getComputedStyle(cur))) return true;
  }
  return false;
}

function originInset(origin: string, border: number, pad: number): number {
  if (origin === "border-box") return 0;
  return origin === "content-box" ? border + pad : border;
}

function readBgOriginRect(element: Element, rect: DOMRect, style: CSSStyleDeclaration) {
  const bL = numPx(style.borderLeftWidth);
  const bR = numPx(style.borderRightWidth);
  const bT = numPx(style.borderTopWidth);
  const bB = numPx(style.borderBottomWidth);
  const pL = numPx(style.paddingLeft);
  const pR = numPx(style.paddingRight);
  const pT = numPx(style.paddingTop);
  const pB = numPx(style.paddingBottom);
  const content = {
    contentLeft: rect.left + bL + pL,
    contentRight: rect.right - bR - pR,
    contentTop: rect.top + bT + pT,
    contentBottom: rect.bottom - bB - pB,
  };
  const view = element.ownerDocument.defaultView;
  if (
    style.backgroundAttachment.trim().toLowerCase() === "fixed" &&
    !hasFixedContainingAncestor(element, view)
  ) {
    return {
      originLeft: 0,
      originWidth: view?.innerWidth ?? rect.width,
      originTop: 0,
      originHeight: view?.innerHeight ?? rect.height,
      ...content,
    };
  }
  const origin = style.backgroundOrigin.trim().toLowerCase();
  const oL = originInset(origin, bL, pL);
  const oR = originInset(origin, bR, pR);
  const oT = originInset(origin, bT, pT);
  const oB = originInset(origin, bB, pB);
  return {
    originLeft: rect.left + oL,
    originWidth: rect.width - oL - oR,
    originTop: rect.top + oT,
    originHeight: rect.height - oT - oB,
    ...content,
  };
}

function isOutsideSpan(
  span: readonly [number, number] | null,
  contentStart: number,
  contentEnd: number,
): boolean {
  return span !== null && (span[1] <= contentStart + 1 || span[0] >= contentEnd - 1);
}

function isSingleNoRepeatBg(style: CSSStyleDeclaration): boolean {
  if (splitSelectorList(style.backgroundImage).length > 1 || style.backgroundSize.includes(",")) {
    return false;
  }
  const repeat = style.backgroundRepeat.trim().toLowerCase();
  return repeat === "no-repeat" || repeat === "no-repeat no-repeat";
}

/** Whether `background-image` overlaps the content box rather than sitting inside icon padding. */
export function hasCoveringBackgroundImage(style: CSSStyleDeclaration, element?: Element): boolean {
  if (style.backgroundImage === "none") return false;
  if (element === undefined || !isSingleNoRepeatBg(style)) return true;
  const tokens = style.backgroundSize.trim().toLowerCase().split(/\s+/);
  const sizeW = tokens[0] ?? "";
  const sizeH = tokens[1] ?? "auto";
  const box = readBgOriginRect(element, element.getBoundingClientRect(), style);
  const xSpan = resolveBgAxis(style.backgroundPositionX, sizeW, box.originLeft, box.originWidth);
  if (isOutsideSpan(xSpan, box.contentLeft, box.contentRight)) return false;
  const ySpan = resolveBgAxis(style.backgroundPositionY, sizeH, box.originTop, box.originHeight);
  return !isOutsideSpan(ySpan, box.contentTop, box.contentBottom);
}

interface TextBounds {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

function isTextParentVisible(node: Node, root: Element, view: Window): boolean {
  const direct = node.parentElement;
  if (direct !== null) {
    const vis = view.getComputedStyle(direct).visibility;
    if (vis === "hidden" || vis === "collapse") return false;
  }
  for (let cur = direct; cur !== null; cur = cur.parentElement) {
    const s = view.getComputedStyle(cur);
    if (s.display === "none" || Number(s.opacity) === 0) return false;
    if (cur === root) break;
  }
  return true;
}

function readTextBounds(element: Element): TextBounds | null {
  const doc = element.ownerDocument;
  const view = doc.defaultView;
  if (view === null) return null;
  const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  let bounds: TextBounds | null = null;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if ((node.nodeValue ?? "").trim() === "" || !isTextParentVisible(node, element, view)) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width <= 0 || r.height <= 0) continue;
      bounds =
        bounds === null
          ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
          : {
              left: Math.min(bounds.left, r.left),
              right: Math.max(bounds.right, r.right),
              top: Math.min(bounds.top, r.top),
              bottom: Math.max(bounds.bottom, r.bottom),
            };
    }
  }
  return bounds;
}

function stripCoversSpan(
  strip: readonly [start: number, end: number],
  text: readonly [start: number, end: number],
): boolean {
  const overlap = Math.max(0, Math.min(strip[1], text[1]) - Math.max(strip[0], text[0]));
  return overlap >= (text[1] - text[0]) * 0.5;
}

function insetBandCovers(
  edge: readonly [start: number, end: number],
  text: readonly [start: number, end: number],
): boolean {
  return edge[1] > edge[0] && stripCoversSpan(edge, text);
}

/** Whether an inset shadow covers at least half of an element's visible text from its padding edge. */
export function insetCoversText(
  lengths: ReadonlyArray<number>,
  element: Element | undefined,
): boolean {
  const [rawX = 0, rawY = 0, , spread = 0] = lengths;
  if (element === undefined || (rawX === 0 && rawY === 0 && spread <= 0)) return false;
  const view = element.ownerDocument.defaultView;
  const text = readTextBounds(element);
  if (view === null || text === null) return false;
  const rect = element.getBoundingClientRect();
  const s = view.getComputedStyle(element);
  const padL = rect.left + numPx(s.borderLeftWidth);
  const padR = rect.right - numPx(s.borderRightWidth);
  const padT = rect.top + numPx(s.borderTopWidth);
  const padB = rect.bottom - numPx(s.borderBottomWidth);
  const textX: readonly [number, number] = [text.left, text.right];
  const textY: readonly [number, number] = [text.top, text.bottom];
  return (
    insetBandCovers([padL, padL + rawX + spread], textX) ||
    insetBandCovers([padR + rawX - spread, padR], textX) ||
    insetBandCovers([padT, padT + rawY + spread], textY) ||
    insetBandCovers([padB + rawY - spread, padB], textY)
  );
}
