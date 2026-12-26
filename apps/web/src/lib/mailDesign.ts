import {
  type AuthoredBox,
  type AutoMarginCandidates,
  collectAutoMarginCandidates,
  hasInlineAutoMargin,
  readAuthoredBoxValues,
} from "./mailCssRules.ts";
import { hasInteractiveBackgroundCss } from "./mailInteractiveCss.ts";
import { hasPositionedBackdrop } from "./mailInteractiveReveal.ts";
import { isPainted, type MailPart } from "./mailParts.ts";

const COLUMN_WIDTH = 400;
const CENTRED = 'table[align="center" i], center table, [align="center" i] > table';

const UNCONSTRAINED_WIDTHS = new Set([
  "",
  "auto",
  "none",
  "100%",
  "100vw",
  "inherit",
  "initial",
  "unset",
  "revert",
  "revert-layer",
]);

function parentContentWidth(parent: HTMLElement): number {
  const view = parent.ownerDocument.defaultView;
  if (view === null) return parent.clientWidth;
  const style = view.getComputedStyle(parent);
  const pad = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
  return parent.clientWidth - (Number.isFinite(pad) ? pad : 0);
}

function isComputedCentred(block: HTMLElement, computed: CSSStyleDeclaration): boolean {
  if (
    computed.float !== "none" ||
    computed.position === "absolute" ||
    computed.position === "fixed"
  ) {
    return false;
  }
  const { marginLeft, marginRight } = block.style;
  if (
    (marginLeft !== "" && marginLeft !== "auto") ||
    (marginRight !== "" && marginRight !== "auto")
  ) {
    return false;
  }
  const left = Number.parseFloat(computed.marginLeft);
  const right = Number.parseFloat(computed.marginRight);
  if (left <= 0 || right <= 0 || Math.abs(left - right) > 1) return false;
  const parent = block.parentElement;
  return parent !== null && block.offsetWidth < parentContentWidth(parent) - 1;
}

function isWidthConstraint(raw: string | null): boolean {
  if (raw === null) return false;
  const value = raw.trim().toLowerCase();
  if (UNCONSTRAINED_WIDTHS.has(value)) return false;
  const num = Number.parseFloat(value);
  if (Number.isFinite(num)) {
    return value.endsWith("%") ? num > 0 && num < 100 : num > 0;
  }
  return value.startsWith("calc(") || value.startsWith("min(") || value.startsWith("clamp(");
}

function isExplicitFullWidth(raw: string): boolean {
  const value = raw.trim().toLowerCase();
  return value === "100%" || value === "100vw";
}

function hasTableCellWidth(table: HTMLElement, view: Window): boolean {
  for (const cell of table.querySelectorAll<HTMLElement>("td, th, col")) {
    if (isWidthConstraint(cell.getAttribute("width"))) return true;
    const authored = readAuthoredBoxValues(view, cell);
    if (isWidthConstraint(authored.width) || isWidthConstraint(authored.maxWidth)) return true;
  }
  return false;
}

function hasExplicitWidth(
  block: HTMLElement,
  computed: CSSStyleDeclaration,
  authored: AuthoredBox,
  view: Window,
): boolean {
  if (isWidthConstraint(computed.maxWidth) || isWidthConstraint(authored.maxWidth)) return true;
  if (isWidthConstraint(authored.width)) return true;
  if (block.tagName === "TABLE") {
    if (isExplicitFullWidth(authored.width)) return false;
    return isNarrowerThanParent(block) || hasTableCellWidth(block, view);
  }
  return false;
}

function isCenterAlign(value: string): boolean {
  return value === "center" || value === "safe center" || value === "unsafe center";
}

function isFlexBoxCentered(
  block: HTMLElement,
  parent: HTMLElement,
  parentStyle: CSSStyleDeclaration,
  isColumnDir: boolean,
): boolean {
  const blockRect = block.getBoundingClientRect();
  const parentRect = parent.getBoundingClientRect();
  const leftInset =
    Number.parseFloat(parentStyle.borderLeftWidth) + Number.parseFloat(parentStyle.paddingLeft);
  const rightInset =
    Number.parseFloat(parentStyle.borderRightWidth) + Number.parseFloat(parentStyle.paddingRight);
  const contentLeft = parentRect.left + leftInset;
  const contentRight = parentRect.right - rightInset;
  const contentWidth = contentRight - contentLeft;
  const leftGap = blockRect.left - contentLeft;
  const rightGap = contentRight - blockRect.right;
  if ((leftGap > 0 && rightGap > 0) || (leftGap < -1 && rightGap < -1)) {
    return Math.abs(leftGap - rightGap) <= 4;
  }
  if (Math.abs(blockRect.width - contentWidth) > 1 || leftGap < -1 || rightGap < -1) return false;
  if (isColumnDir) return true;
  const view = block.ownerDocument.defaultView;
  if (view === null) return false;
  const visible = [...parent.children].filter(
    (child) => view.getComputedStyle(child).display !== "none",
  );
  return visible.length === 1;
}

function effectiveFlexAlign(
  isColumnDir: boolean,
  parentStyle: CSSStyleDeclaration,
  computed: CSSStyleDeclaration,
): string {
  if (!isColumnDir) return parentStyle.justifyContent;
  return computed.alignSelf === "auto" ? parentStyle.alignItems : computed.alignSelf;
}

function isFlexCentred(
  block: HTMLElement,
  computed: CSSStyleDeclaration,
  styles?: ReadonlyMap<Element, CSSStyleDeclaration>,
): boolean {
  const parent = block.parentElement;
  const view = block.ownerDocument.defaultView;
  if (parent === null || view === null) return false;
  const parentStyle = styles?.get(parent) ?? view.getComputedStyle(parent);
  if (parentStyle.display !== "flex" && parentStyle.display !== "inline-flex") return false;
  const isColumnDir = parentStyle.flexDirection.startsWith("column");
  if (!isCenterAlign(effectiveFlexAlign(isColumnDir, parentStyle, computed))) return false;
  return isFlexBoxCentered(block, parent, parentStyle, isColumnDir);
}

function isNarrowerThanParent(block: HTMLElement): boolean {
  const parent = block.parentElement;
  return parent !== null && block.offsetWidth < parentContentWidth(parent) - 1;
}

function couldHaveAutoMargin(block: HTMLElement, candidates: AutoMarginCandidates): boolean {
  return candidates === "all" || candidates.has(block) || hasInlineAutoMargin(block);
}

function pxValue(raw: string): number {
  return raw.endsWith("px") ? Number.parseFloat(raw) : 0;
}

interface ColumnContext {
  readonly candidates: AutoMarginCandidates;
  readonly styles?: ReadonlyMap<Element, CSSStyleDeclaration> | undefined;
}

function isCentredBlock(
  block: HTMLElement,
  computed: CSSStyleDeclaration,
  autoCentred: boolean,
  styles?: ReadonlyMap<Element, CSSStyleDeclaration>,
): boolean {
  return (
    autoCentred ||
    block.matches(CENTRED) ||
    isComputedCentred(block, computed) ||
    isFlexCentred(block, computed, styles)
  );
}

function meetsColumnWidth(
  block: HTMLElement,
  computed: CSSStyleDeclaration,
  authored: AuthoredBox,
): boolean {
  const maxPx = Math.max(pxValue(computed.maxWidth), pxValue(authored.maxWidth));
  return (
    block.offsetWidth >= COLUMN_WIDTH ||
    maxPx >= COLUMN_WIDTH ||
    pxValue(authored.width) >= COLUMN_WIDTH
  );
}

function canAutoCentre(computed: CSSStyleDeclaration): boolean {
  return (
    computed.float === "none" && computed.position !== "absolute" && computed.position !== "fixed"
  );
}

/** Whether a block is centred and was given a width, so that a notice across the top is not. */
function isColumn(block: HTMLElement, computed: CSSStyleDeclaration, ctx: ColumnContext): boolean {
  const view = block.ownerDocument.defaultView;
  if (view === null || block.offsetWidth === 0 || block.offsetHeight === 0) return false;
  let cached: AuthoredBox | null = null;
  const readBox = () => (cached ??= readAuthoredBoxValues(view, block));
  const autoCentred =
    canAutoCentre(computed) &&
    couldHaveAutoMargin(block, ctx.candidates) &&
    readBox().marginLeft === "auto" &&
    readBox().marginRight === "auto";
  if (!isCentredBlock(block, computed, autoCentred, ctx.styles)) return false;
  const authored = readBox();
  if (!meetsColumnWidth(block, computed, authored)) return false;
  return (
    hasExplicitWidth(block, computed, authored, view) ||
    (autoCentred && isNarrowerThanParent(block))
  );
}

/** Whether most of the text is on paint, from the first words to the last. */
function isPaintedAround(parts: ReadonlyArray<MailPart>): boolean {
  const texts = parts.filter((part) => part.textLength > 0 && !part.isHidden);
  const painted = texts.filter((part) => part.isColouredPaint);
  const countText = (total: number, part: MailPart) => total + part.textLength;
  const isMostPainted = painted.reduce(countText, 0) > texts.reduce(countText, 0) / 2;
  return isMostPainted && painted[0] === texts[0] && painted.at(-1) === texts.at(-1);
}

function isBrokenImage(img: HTMLImageElement): boolean {
  return img.complete && img.naturalWidth === 0;
}

const TINY_HEIGHT_RE = /^(\d+(?:\.\d+)?)(px)?$/;

function isTinyHeightValue(raw: string | null): boolean {
  if (raw === null) return false;
  const value = raw.trim().toLowerCase();
  if (value === "" || value === "auto" || value === "none") return false;
  if (Number.parseFloat(value) === 0) return true;
  const match = TINY_HEIGHT_RE.exec(value);
  return match !== null && Number(match[1]) <= 2;
}

function hasTinyStylesheetHeight(img: HTMLImageElement): boolean {
  const view = img.ownerDocument.defaultView;
  if (view === null) return false;
  return isTinyHeightValue(readAuthoredBoxValues(view, img).height);
}

function isVisibleImage(part: MailPart): boolean {
  if (part.element.tagName !== "IMG") return false;
  const img = part.element as HTMLImageElement;
  if (isBrokenImage(img)) return false;
  if (img.offsetWidth <= 2) return false;
  if (img.offsetHeight > 2) return true;
  if (img.complete || img.offsetHeight > 0) return false;
  if (
    isTinyHeightValue(part.style.maxHeight) ||
    isTinyHeightValue(img.style.height) ||
    isTinyHeightValue(img.getAttribute("height"))
  ) {
    return false;
  }
  return !hasTinyStylesheetHeight(img);
}

function isHiddenVisibility(visibility: string): boolean {
  return visibility === "hidden" || visibility === "collapse";
}

function hasVisibleContent(block: HTMLElement, parts: ReadonlyArray<MailPart>): boolean {
  return parts.some(
    (part) =>
      !part.isRemoved &&
      !isHiddenVisibility(part.style.visibility) &&
      ((!part.isHidden && part.textLength > 0) || isVisibleImage(part)) &&
      block.contains(part.element),
  );
}

function isColumnBlock(el: HTMLElement, style: CSSStyleDeclaration, ctx: ColumnContext): boolean {
  return (el.tagName === "TABLE" || el.tagName === "DIV") && isColumn(el, style, ctx);
}

/**
 * Whether a newly loaded image sits inside a centred column that would classify the mail as
 * designed.
 */
export function isImageInDesignedColumn(view: Window, image: HTMLImageElement): boolean {
  if (isBrokenImage(image) || image.offsetWidth <= 2 || image.offsetHeight <= 2) return false;
  const imgStyle = view.getComputedStyle(image);
  if (isHiddenVisibility(imgStyle.visibility) || Number(imgStyle.opacity) === 0) return false;
  const ctx: ColumnContext = { candidates: collectAutoMarginCandidates(view.document) };
  let hasColumn = false;
  for (
    let el = image.parentElement;
    el !== null && el !== view.document.body;
    el = el.parentElement
  ) {
    const style = view.getComputedStyle(el);
    if (style.display === "none" || (style.display !== "contents" && Number(style.opacity) === 0)) {
      return false;
    }
    if (isColumnBlock(el, style, ctx)) hasColumn = true;
  }
  return hasColumn;
}

/** Whether a mail was laid out by a designer, as a newsletter is. */
export function isDesigned(parts: ReadonlyArray<MailPart>, doc?: Document): boolean {
  if (doc !== undefined && hasInteractiveBackgroundCss(doc)) return true;
  const view = doc?.defaultView ?? null;
  if (view !== null && hasPositionedBackdrop(parts, view, isPainted)) return true;
  const styles = new Map<Element, CSSStyleDeclaration>();
  for (const part of parts) styles.set(part.element, part.style);
  const ctx: ColumnContext = {
    candidates: doc !== undefined ? collectAutoMarginCandidates(doc) : "all",
    styles,
  };
  const hasColumn = parts.some(
    (part) =>
      !part.isRemoved &&
      isColumnBlock(part.element, part.style, ctx) &&
      hasVisibleContent(part.element, parts),
  );
  return hasColumn || isPaintedAround(parts);
}
