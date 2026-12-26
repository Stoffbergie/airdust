import type { MailPart } from "./mailParts.ts";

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

function isComputedCentred(block: HTMLElement, computed: CSSStyleDeclaration): boolean {
  const { marginLeft, marginRight } = block.style;
  if (
    (marginLeft !== "" && marginLeft !== "auto") ||
    (marginRight !== "" && marginRight !== "auto")
  ) {
    return false;
  }
  const parent = block.parentElement;
  if (parent === null || block.offsetWidth >= parent.clientWidth) return false;
  const left = Number.parseFloat(computed.marginLeft);
  const right = Number.parseFloat(computed.marginRight);
  return left > 0 && right > 0 && Math.abs(left - right) <= 1;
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

function hasColumnConstraint(block: HTMLElement, computed: CSSStyleDeclaration): boolean {
  if (isWidthConstraint(computed.maxWidth)) return true;
  if (isWidthConstraint(block.style.width)) return true;
  if (block.tagName === "TABLE" && isWidthConstraint(block.getAttribute("width"))) return true;
  const parent = block.parentElement;
  return parent !== null && block.offsetWidth < parent.clientWidth;
}

function isFlexCentred(block: HTMLElement): boolean {
  const parent = block.parentElement;
  const view = block.ownerDocument.defaultView;
  if (parent === null || view === null) return false;
  const parentStyle = view.getComputedStyle(parent);
  if (parentStyle.display !== "flex" && parentStyle.display !== "inline-flex") return false;
  const isColumnDir = parentStyle.flexDirection.startsWith("column");
  return (isColumnDir ? parentStyle.alignItems : parentStyle.justifyContent) === "center";
}

function isAutoMargin(block: HTMLElement): boolean {
  const { marginLeft, marginRight, marginInlineStart, marginInlineEnd } = block.style;
  return (
    (marginLeft === "auto" && marginRight === "auto") ||
    (marginInlineStart === "auto" && marginInlineEnd === "auto")
  );
}

/** Whether a block is centred and was given a width, so that a notice across the top is not. */
function isColumn(block: HTMLElement, computed: CSSStyleDeclaration): boolean {
  if (block.offsetWidth === 0 || block.offsetHeight === 0) return false;
  const maxPx = computed.maxWidth.endsWith("px") ? Number.parseFloat(computed.maxWidth) : 0;
  if (block.offsetWidth < COLUMN_WIDTH && maxPx < COLUMN_WIDTH) return false;
  const isCentred =
    block.matches(CENTRED) ||
    isAutoMargin(block) ||
    isComputedCentred(block, computed) ||
    isFlexCentred(block);
  return isCentred && hasColumnConstraint(block, computed);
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

interface MatchedHeight {
  height: string;
  important: boolean;
  tinyMax: boolean;
}

function matchesSelector(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function applyHeightStyleRule(
  rule: CSSStyleRule,
  img: HTMLImageElement,
  found: MatchedHeight,
): void {
  const { height, maxHeight } = rule.style;
  if ((height === "" && maxHeight === "") || !matchesSelector(img, rule.selectorText)) return;
  if (maxHeight !== "") found.tinyMax = isTinyHeightValue(maxHeight);
  if (height === "") return;
  const isImportant = rule.style.getPropertyPriority("height") === "important";
  if (isImportant || !found.important) {
    found.height = height;
    found.important = isImportant;
  }
}

function walkMatchingHeight(
  rules: CSSRuleList,
  img: HTMLImageElement,
  view: Window,
  found: MatchedHeight,
): void {
  for (const rule of rules) {
    if ("selectorText" in rule && "style" in rule) {
      applyHeightStyleRule(rule as CSSStyleRule, img, found);
    } else if ("media" in rule && "cssRules" in rule) {
      const media = rule as CSSMediaRule;
      if (view.matchMedia(media.media.mediaText).matches) {
        walkMatchingHeight(media.cssRules, img, view, found);
      }
    } else if ("cssRules" in rule) {
      walkMatchingHeight((rule as CSSGroupingRule).cssRules, img, view, found);
    }
  }
}

function hasTinyStylesheetHeight(img: HTMLImageElement): boolean {
  const view = img.ownerDocument.defaultView;
  if (view === null) return false;
  const found: MatchedHeight = { height: "", important: false, tinyMax: false };
  for (const sheet of img.ownerDocument.styleSheets) {
    if (sheet.disabled) continue;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    walkMatchingHeight(rules, img, view, found);
  }
  return found.tinyMax || isTinyHeightValue(found.height);
}

function isVisibleImage(part: MailPart): boolean {
  if (part.element.tagName !== "IMG") return false;
  const img = part.element as HTMLImageElement;
  if (isBrokenImage(img)) return false;
  if (img.offsetWidth <= 2) return false;
  if (img.offsetHeight > 2) return true;
  if (img.complete || img.offsetHeight > 0) return false;
  if (isTinyHeightValue(img.style.height) || isTinyHeightValue(img.getAttribute("height"))) {
    return false;
  }
  return !hasTinyStylesheetHeight(img);
}

function hasVisibleContent(block: HTMLElement, parts: ReadonlyArray<MailPart>): boolean {
  return parts.some(
    (part) =>
      !part.isRemoved &&
      part.style.visibility !== "hidden" &&
      ((!part.isHidden && part.textLength > 0) || isVisibleImage(part)) &&
      block.contains(part.element),
  );
}

function isColumnBlock(el: HTMLElement, style: CSSStyleDeclaration): boolean {
  return (el.tagName === "TABLE" || el.tagName === "DIV") && isColumn(el, style);
}

/**
 * Whether a newly loaded image sits inside a centred column that would classify the mail as
 * designed.
 */
export function isImageInDesignedColumn(view: Window, image: HTMLImageElement): boolean {
  if (isBrokenImage(image) || image.offsetWidth <= 2 || image.offsetHeight <= 2) return false;
  const imgStyle = view.getComputedStyle(image);
  if (imgStyle.visibility === "hidden" || Number(imgStyle.opacity) === 0) return false;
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
    if (isColumnBlock(el, style)) hasColumn = true;
  }
  return hasColumn;
}

/** Whether a mail was laid out by a designer, as a newsletter is. */
export function isDesigned(parts: ReadonlyArray<MailPart>): boolean {
  const hasColumn = parts.some(
    (part) =>
      !part.isRemoved &&
      isColumnBlock(part.element, part.style) &&
      hasVisibleContent(part.element, parts),
  );
  return hasColumn || isPaintedAround(parts);
}
