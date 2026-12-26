function delimiterDelta(ch: string): number {
  if (ch === "(" || ch === "[") return 1;
  return ch === ")" || ch === "]" ? -1 : 0;
}

/** Splits a CSS selector list at top-level commas, preserving commas inside `(...)` and `[...]`. */
export function splitSelectorList(selectorText: string): Array<string> {
  const items: Array<string> = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i] ?? "";
    if (quote !== "") {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "," && depth === 0) {
      items.push(selectorText.slice(start, i));
      start = i + 1;
    } else depth = Math.max(0, depth + delimiterDelta(ch));
  }
  items.push(selectorText.slice(start));
  return items;
}

export function isStyleRule(rule: CSSRule): rule is CSSStyleRule {
  return "selectorText" in rule && "style" in rule;
}

export function isNestedDeclRule(
  rule: CSSRule,
): rule is CSSRule & { readonly style: CSSStyleDeclaration } {
  return !("selectorText" in rule) && "style" in rule;
}

export function isMediaRule(rule: CSSRule): rule is CSSMediaRule {
  return "media" in rule && "cssRules" in rule;
}

export function isSupportsRule(rule: CSSRule): rule is CSSSupportsRule {
  return rule.type === 12 && "conditionText" in rule && "cssRules" in rule;
}

export function isContainerRule(rule: CSSRule): boolean {
  return "containerQuery" in rule || "containerName" in rule;
}

export function isScopeRule(rule: CSSRule): boolean {
  return "start" in rule && "cssRules" in rule;
}

export function isGroupingRule(rule: CSSRule): rule is CSSGroupingRule {
  return "cssRules" in rule;
}

export function supportsCondition(cond: string): boolean {
  return typeof CSS !== "object" || typeof CSS.supports !== "function" || CSS.supports(cond);
}

function replaceUnquotedAmpersands(
  selector: string,
  replacement: string,
): { readonly count: number; readonly inParens: boolean; readonly value: string } {
  let out = "";
  let quote = "";
  let count = 0;
  let depth = 0;
  let inParens = false;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i] ?? "";
    if (ch === "\\" && i + 1 < selector.length) {
      out += selector.slice(i, i + 2);
      i += 1;
    } else if (quote !== "") {
      if (ch === quote) quote = "";
      out += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
    } else if (ch === "&") {
      count += 1;
      if (depth > 0) inParens = true;
      out += replacement;
    } else {
      depth = Math.max(0, depth + delimiterDelta(ch));
      out += ch;
    }
  }
  return { count, inParens, value: out };
}

/** Combines a parent CSS selector with a nested child selector list. */
export function combineNestedSelector(parent: string, child: string): string {
  if (parent === "") return child;
  const parents = splitSelectorList(parent).map((s) => s.trim());
  const children = splitSelectorList(child).map((s) => s.trim());
  return children
    .flatMap((c) => {
      const probe = replaceUnquotedAmpersands(c, `:is(${parent})`);
      if (probe.count > 1 || probe.inParens) return [probe.value];
      if (probe.count === 0) return parents.map((p) => `${p} ${c}`);
      return parents.map((p) => replaceUnquotedAmpersands(c, `:is(${p})`).value);
    })
    .join(", ");
}

/** Browser-resolved specified box values read while the element is temporarily `display: none`. */
export interface AuthoredBox {
  readonly width: string;
  readonly maxWidth: string;
  readonly marginLeft: string;
  readonly marginRight: string;
  readonly height: string;
}

function readHiddenBox(view: Window, el: HTMLElement): AuthoredBox {
  const { width, maxWidth, marginLeft, marginRight, height } = view.getComputedStyle(el);
  return { width, maxWidth, marginLeft, marginRight, height };
}

/**
 * Reads Blink's cascaded box values (`"auto"`, `"600px"`, `"100%"`, `"0px"`) with full `@layer`,
 * `@scope`, `@container`, `@media`, `@supports`, specificity, and logical/physical margin cascade.
 */
export function readAuthoredBoxValues(view: Window, el: HTMLElement): AuthoredBox {
  const doc = el.ownerDocument;
  const styleEl = doc.createElement("style");
  styleEl.textContent = '[data-airdust-measure="1"]:not(#_a#_b#_c) { display: none !important; }';
  const prevStyleAttr = el.getAttribute("style");
  let usedInline = false;
  try {
    (doc.head ?? doc.documentElement).append(styleEl);
    el.setAttribute("data-airdust-measure", "1");
    if (view.getComputedStyle(el).display !== "none") {
      usedInline = true;
      const nextStyle =
        prevStyleAttr !== null && prevStyleAttr !== ""
          ? `${prevStyleAttr}; display: none !important;`
          : "display: none !important;";
      el.setAttribute("style", nextStyle);
    }
    return readHiddenBox(view, el);
  } finally {
    el.removeAttribute("data-airdust-measure");
    styleEl.remove();
    if (usedInline) {
      if (prevStyleAttr === null) el.removeAttribute("style");
      else el.setAttribute("style", prevStyleAttr);
    }
  }
}

const AUTO_MARGIN_TOKEN_RE = /\bauto\b|\binherit\b|var\(/i;
const MARGIN_PROPS = [
  "margin",
  "margin-left",
  "margin-right",
  "margin-inline",
  "margin-inline-start",
  "margin-inline-end",
] as const;

export function hasInlineAutoMargin(el: HTMLElement): boolean {
  return MARGIN_PROPS.some((prop) => AUTO_MARGIN_TOKEN_RE.test(el.style.getPropertyValue(prop)));
}

function hasRuleAutoMargin(style: CSSStyleDeclaration): boolean {
  return MARGIN_PROPS.some((prop) => AUTO_MARGIN_TOKEN_RE.test(style.getPropertyValue(prop)));
}

/** Sound superset of elements matched by stylesheet rules that could produce `margin: auto`. */
export type AutoMarginCandidates = ReadonlySet<Element> | "all";

interface CandidateScope {
  readonly parentSel: string;
  readonly scopeStart: string;
  readonly implicitRoot: Element | null;
}

function addSelectorMatches(
  doc: Document,
  selector: string,
  scope: CandidateScope,
  out: Set<Element>,
): boolean {
  const hasScopePseudo = /:scope\b/i.test(selector);
  if (hasScopePseudo && scope.scopeStart === "" && scope.implicitRoot !== null) {
    out.add(scope.implicitRoot);
  }
  const replacement = scope.scopeStart !== "" ? `:is(${scope.scopeStart})` : "*";
  try {
    for (const el of doc.querySelectorAll(selector.replace(/:scope\b/gi, replacement))) {
      out.add(el);
    }
    return false;
  } catch {
    return true;
  }
}

function collectStyleRuleCandidates(
  doc: Document,
  rule: CSSStyleRule,
  scope: CandidateScope,
  out: Set<Element>,
): boolean {
  const effectiveSel = combineNestedSelector(scope.parentSel, rule.selectorText);
  if (hasRuleAutoMargin(rule.style) && addSelectorMatches(doc, effectiveSel, scope, out)) {
    return true;
  }
  const nested = (rule as CSSStyleRule & { readonly cssRules?: CSSRuleList }).cssRules;
  if (nested === undefined || nested.length === 0) return false;
  return collectRuleCandidates(doc, nested, { ...scope, parentSel: effectiveSel }, out);
}

function nextCandidateScope(rule: CSSGroupingRule, scope: CandidateScope): CandidateScope {
  if (!isScopeRule(rule)) return scope;
  const start = (rule as CSSGroupingRule & { readonly start?: string | null }).start?.trim() ?? "";
  if (start !== "") return { ...scope, scopeStart: start, implicitRoot: null };
  const owner = rule.parentStyleSheet?.ownerNode?.parentElement ?? scope.implicitRoot;
  return { ...scope, scopeStart: "", implicitRoot: owner };
}

function collectNestedDeclCandidates(
  doc: Document,
  style: CSSStyleDeclaration,
  scope: CandidateScope,
  out: Set<Element>,
): boolean {
  if (!hasRuleAutoMargin(style)) return false;
  const sel = scope.parentSel || scope.scopeStart;
  if (sel !== "") return addSelectorMatches(doc, sel, scope, out);
  if (scope.implicitRoot !== null) out.add(scope.implicitRoot);
  return false;
}

function collectRuleCandidates(
  doc: Document,
  rules: CSSRuleList,
  scope: CandidateScope,
  out: Set<Element>,
): boolean {
  for (const rule of rules) {
    if (isStyleRule(rule)) {
      if (collectStyleRuleCandidates(doc, rule, scope, out)) return true;
    } else if (isNestedDeclRule(rule)) {
      if (collectNestedDeclCandidates(doc, rule.style, scope, out)) return true;
    } else if (isGroupingRule(rule)) {
      if (collectRuleCandidates(doc, rule.cssRules, nextCandidateScope(rule, scope), out)) {
        return true;
      }
    }
  }
  return false;
}

/** Formats an active `@container` rule header for Blink condition probing. */
export function containerHeader(rule: CSSRule): string {
  const cRule = rule as CSSRule & {
    readonly conditionText?: string;
    readonly containerName?: string;
    readonly containerQuery?: string;
  };
  const cond = cRule.conditionText?.trim();
  if (cond !== undefined && cond !== "") return `@container ${cond}`;
  const query = `${cRule.containerName?.trim() ?? ""} ${cRule.containerQuery?.trim() ?? ""}`.trim();
  return `@container ${query}`;
}

/** Runs a probe selector while optionally marking an implicit `@scope` root element. */
export function queryProbeHits(
  doc: Document,
  probe: string,
  scopeRoot: Element | null,
): Array<Element> | null {
  const needsMark = scopeRoot !== null && probe.includes('[data-airdust-scope="1"]');
  if (needsMark) scopeRoot.setAttribute("data-airdust-scope", "1");
  try {
    return [...doc.querySelectorAll(probe)];
  } catch {
    return null;
  } finally {
    if (needsMark) scopeRoot.removeAttribute("data-airdust-scope");
  }
}

/** Filters `elements` to those matching all nested `@container` / `@scope` wrappers via Blink. */
export function filterByConditionWrappers(
  doc: Document,
  view: Window,
  elements: ReadonlyArray<Element>,
  options: {
    readonly wrappers: ReadonlyArray<string>;
    readonly scopeRoot?: Element | null | undefined;
  },
): Array<Element> {
  const { wrappers, scopeRoot } = options;
  if (wrappers.length === 0 || elements.length === 0) return [...elements];
  const open = wrappers.map((w) => `${w} {`).join(" ");
  const close = "}".repeat(wrappers.length);
  const style = doc.createElement("style");
  style.textContent = `[data-airdust-q="1"] { --airdust-q: 0; } ${open} :scope[data-airdust-q="1"], [data-airdust-q="1"] { --airdust-q: 1 !important; } ${close}`;
  const marked: Array<Element> = [];
  try {
    scopeRoot?.setAttribute("data-airdust-scope", "1");
    (doc.head ?? doc.documentElement).append(style);
    for (const el of elements) {
      el.setAttribute("data-airdust-q", "1");
      marked.push(el);
    }
    return marked.filter(
      (el) => view.getComputedStyle(el).getPropertyValue("--airdust-q").trim() === "1",
    );
  } finally {
    for (const el of marked) el.removeAttribute("data-airdust-q");
    scopeRoot?.removeAttribute("data-airdust-scope");
    style.remove();
  }
}

/**
 * Collects a sound superset of elements that could receive `auto` horizontal margins from author
 * stylesheets so plain blocks without margin rules skip `display: none` probing.
 */
export function collectAutoMarginCandidates(doc: Document): AutoMarginCandidates {
  const out = new Set<Element>();
  const rootScope: CandidateScope = { parentSel: "", scopeStart: "", implicitRoot: null };
  for (const sheet of doc.styleSheets) {
    if (sheet.disabled) continue;
    try {
      if (collectRuleCandidates(doc, sheet.cssRules, rootScope, out)) return "all";
    } catch {
      continue;
    }
  }
  return out;
}
