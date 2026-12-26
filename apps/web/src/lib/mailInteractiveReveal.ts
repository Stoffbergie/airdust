import { createsFixedContainingBlock } from "./mailBgImage.ts";
import { splitSelectorList } from "./mailCssRules.ts";

const INTERACTIVE_PSEUDO_RE =
  /:(?:hover|focus-visible|focus-within|focus|active|checked|open|popover-open)(?![\w-])/gi;
const INTERACTIVE_RUN_RE =
  /(?::(?:hover|focus-visible|focus-within|focus|active|checked|open|popover-open)(?![\w-]))+/gi;
const TRAILING_PSEUDO_RE = /(::?(?:before|after|first-letter|first-line)|::marker)$/i;
const BOUNDARY_BEFORE_RE = /(?:^|[(\s,>+~])$/;
const BOUNDARY_AFTER_RE = /^(?:$|[)\s,>+~])/;

export interface RevealedSets {
  readonly display: Set<Element>;
  readonly visibility: Set<Element>;
}

/** Whether a selector branch contains any interactive pseudo-class. */
export function hasInteractivePseudo(branch: string): boolean {
  INTERACTIVE_PSEUDO_RE.lastIndex = 0;
  return INTERACTIVE_PSEUDO_RE.test(branch);
}

/** Splits a selector branch into its base element selector and optional trailing pseudo-element. */
export function extractTargetPseudo(branch: string): {
  readonly base: string;
  readonly pseudo: string | null;
} {
  const trimmed = branch.trim();
  const match = TRAILING_PSEUDO_RE.exec(trimmed);
  if (match === null) return { base: trimmed, pseudo: null };
  const raw = (match[1] ?? "").toLowerCase();
  const pseudo = raw.startsWith("::") ? raw : `:${raw}`;
  return { base: trimmed.slice(0, match.index).trim(), pseudo };
}

function findMatchingParen(text: string, openIdx: number): number {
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

function stripInteractiveNots(selector: string): string {
  let out = "";
  let pos = 0;
  while (pos < selector.length) {
    const notRe = /:not\(/gi;
    notRe.lastIndex = pos;
    const hit = notRe.exec(selector);
    if (hit === null) return `${out}${selector.slice(pos)}`;
    const open = hit.index + hit[0].length - 1;
    const close = findMatchingParen(selector, open);
    if (close === -1) return `${out}${selector.slice(pos)}`;
    const inner = selector.slice(open + 1, close);
    if (hasInteractivePseudo(inner)) {
      out += selector.slice(pos, hit.index);
      const before = out;
      const after = selector.slice(close + 1);
      if (BOUNDARY_BEFORE_RE.test(before) && BOUNDARY_AFTER_RE.test(after)) out += "*";
    } else {
      out += selector.slice(pos, close + 1);
    }
    pos = close + 1;
  }
  return out;
}

function replaceInteractiveRun(match: string, offset: number, full: string): string {
  const before = full.slice(0, offset);
  const after = full.slice(offset + match.length);
  return BOUNDARY_BEFORE_RE.test(before) && BOUNDARY_AFTER_RE.test(after) ? "*" : "";
}

/** Strips interactive pseudo-classes (including nested `:not(...)`) to probe resting DOM matches. */
export function stripInteractiveForProbe(
  base: string,
  scopeStart: string | null,
  hasImplicitRoot: boolean,
): string {
  let cleaned = stripInteractiveNots(base)
    .replace(INTERACTIVE_RUN_RE, replaceInteractiveRun)
    .trim();
  if (cleaned.includes(":scope")) {
    if (scopeStart !== null) cleaned = cleaned.replace(/:scope\b/gi, `:is(${scopeStart})`);
    else if (hasImplicitRoot) cleaned = cleaned.replace(/:scope\b/gi, '[data-airdust-scope="1"]');
  }
  return cleaned;
}

/** Strips interactive pseudo-classes from every comma-separated branch of a `@scope` selector. */
export function stripScopeSelector(
  raw: string,
  scopeStart: string | null,
  hasImplicitRoot: boolean,
): string {
  if (raw === "" || !hasInteractivePseudo(raw)) return raw;
  return splitSelectorList(raw)
    .map((branch) => stripInteractiveForProbe(branch, scopeStart, hasImplicitRoot))
    .filter((branch) => branch !== "")
    .join(", ");
}

/** Whether a rule declaration sets `display` to a visible value. */
export function ruleRevealsDisplay(style: CSSStyleDeclaration | null): boolean {
  if (style === null) return false;
  const disp = style.display.trim().toLowerCase();
  return disp !== "" && disp !== "none";
}

/** Whether a rule declaration sets `visibility: visible`. */
export function ruleRevealsVisibility(style: CSSStyleDeclaration | null): boolean {
  return style !== null && style.visibility.trim().toLowerCase() === "visible";
}

function hasDisplayNoneAncestor(el: Element, view: Window): boolean {
  for (let cur = el.parentElement; cur !== null; cur = cur.parentElement) {
    if (view.getComputedStyle(cur).display === "none") return true;
  }
  return false;
}

function hasLayoutBox(el: Element, view: Window): boolean {
  const style = view.getComputedStyle(el);
  return style.display === "contents" || el.getClientRects().length > 0;
}

function isRenderedVisible(el: Element, view: Window): boolean {
  if (hasDisplayNoneAncestor(el, view)) return false;
  const style = view.getComputedStyle(el);
  if (style.display === "none") return false;
  if (style.visibility === "hidden" || style.visibility === "collapse") return false;
  return hasLayoutBox(el, view);
}

function hasRevealedVisibility(
  el: Element,
  ruleStyle: CSSStyleDeclaration | null,
  revealed: RevealedSets,
  view: Window,
): boolean {
  if (ruleRevealsVisibility(ruleStyle) || revealed.visibility.has(el)) return true;
  for (let cur = el.parentElement; cur !== null; cur = cur.parentElement) {
    if (revealed.visibility.has(cur)) return true;
    const vis = view.getComputedStyle(cur).visibility;
    if (vis !== "hidden" && vis !== "collapse") return false;
  }
  return false;
}

function findTopDisplayReveal(
  el: Element,
  ruleStyle: CSSStyleDeclaration | null,
  revealed: RevealedSets,
  view: Window,
): Element | null | "blocked" {
  let top: Element | null = null;
  for (let cur: Element | null = el; cur !== null; cur = cur.parentElement) {
    if (view.getComputedStyle(cur).display !== "none") continue;
    const canShow = (cur === el && ruleRevealsDisplay(ruleStyle)) || revealed.display.has(cur);
    if (!canShow) return "blocked";
    top = cur;
  }
  return top;
}

/** Whether `el` is currently visible or can be revealed by interactive rules on the document. */
export function isVisibleOrRevealable(
  el: Element,
  ruleStyle: CSSStyleDeclaration | null,
  revealed: RevealedSets,
  view: Window,
): boolean {
  if (isRenderedVisible(el, view)) return true;
  const style = view.getComputedStyle(el);
  const isHiddenVis = style.visibility === "hidden" || style.visibility === "collapse";
  const topHidden = findTopDisplayReveal(el, ruleStyle, revealed, view);
  if (topHidden === "blocked") return false;
  if (topHidden !== null) {
    const parent = topHidden.parentElement;
    if (parent === null || !hasLayoutBox(parent, view)) return false;
    return !isHiddenVis || hasRevealedVisibility(el, ruleStyle, revealed, view);
  }
  if (!isHiddenVis || !hasRevealedVisibility(el, ruleStyle, revealed, view)) return false;
  return hasLayoutBox(el, view);
}

interface PositionedPartLike {
  readonly element: HTMLElement;
  readonly style: CSSStyleDeclaration;
  readonly isRemoved: boolean;
  readonly isHidden: boolean;
  readonly isWhitePage: boolean;
  readonly opacity: number;
  readonly textLength: number;
}

const BACKDROP_MEDIA_TAGS = new Set(["IMG", "SVG", "VIDEO", "CANVAS", "PICTURE"]);

function clipByOverflow(box: DOMRect, cur: HTMLElement, view: Window): DOMRect | null {
  const s = view.getComputedStyle(cur);
  const clipX = s.overflowX === "hidden" || s.overflowX === "clip";
  const clipY = s.overflowY === "hidden" || s.overflowY === "clip";
  if (!clipX && !clipY) return box;
  const r = cur.getBoundingClientRect();
  const left = clipX ? Math.max(box.left, r.left) : box.left;
  const right = clipX ? Math.min(box.right, r.right) : box.right;
  const top = clipY ? Math.max(box.top, r.top) : box.top;
  const bottom = clipY ? Math.min(box.bottom, r.bottom) : box.bottom;
  return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : null;
}

function clipsPositionedChild(
  cur: HTMLElement,
  pos: string,
  anchor: Element | null,
  view: Window,
): boolean {
  if (pos === "fixed") return createsFixedContainingBlock(view.getComputedStyle(cur));
  return anchor === null || cur.contains(anchor);
}

function visiblePositionedRect(el: HTMLElement, pos: string, view: Window): DOMRect | null {
  let box = el.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  const docEl = el.ownerDocument.documentElement;
  const anchor = pos === "absolute" ? (el.offsetParent ?? null) : null;
  for (let cur = el.parentElement; cur !== null && cur !== docEl; cur = cur.parentElement) {
    if (!clipsPositionedChild(cur, pos, anchor, view)) continue;
    const next = clipByOverflow(box, cur, view);
    if (next === null) return null;
    box = next;
  }
  return box;
}

function isBackdropCandidate(
  part: PositionedPartLike,
  isPaintedStyle: (style: CSSStyleDeclaration, element?: Element) => boolean,
): boolean {
  const pos = part.style.position;
  if ((pos !== "absolute" && pos !== "fixed") || part.isRemoved || part.opacity <= 0.1) {
    return false;
  }
  if (part.style.visibility !== "visible") return false;
  if (BACKDROP_MEDIA_TAGS.has(part.element.tagName.toUpperCase())) return true;
  return !part.isWhitePage && isPaintedStyle(part.style, part.element);
}

function rectsTouch(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function overlapsBackdrop(
  textEl: HTMLElement,
  backdrops: ReadonlyArray<{ readonly el: HTMLElement; readonly box: DOMRect }>,
): boolean {
  const rect = textEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  return backdrops.some(
    (bg) => textEl !== bg.el && !bg.el.contains(textEl) && rectsTouch(bg.box, rect),
  );
}

/** Whether any visible positioned painted/media element overlaps non-descendant visible text. */
export function hasPositionedBackdrop(
  parts: ReadonlyArray<PositionedPartLike>,
  view: Window,
  isPaintedStyle: (style: CSSStyleDeclaration, element?: Element) => boolean,
): boolean {
  const backdrops: Array<{ readonly el: HTMLElement; readonly box: DOMRect }> = [];
  for (const part of parts) {
    if (!isBackdropCandidate(part, isPaintedStyle)) continue;
    const box = visiblePositionedRect(part.element, part.style.position, view);
    if (box !== null) backdrops.push({ el: part.element, box });
  }
  if (backdrops.length === 0) return false;
  return parts.some(
    (part) =>
      !part.isRemoved &&
      !part.isHidden &&
      part.textLength > 0 &&
      overlapsBackdrop(part.element, backdrops),
  );
}
