import {
  combineNestedSelector,
  isGroupingRule,
  isMediaRule,
  isStyleRule,
  isSupportsRule,
  splitSelectorList,
  supportsCondition,
} from "./mailCssRules.ts";

const DARK_SCHEME_RE = /prefers-color-scheme\s*:\s*dark/i;
const LIGHT_SCHEME_RE = /prefers-color-scheme\s*:\s*light/i;
const DARK_FEATURE_RE = /\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;
const LIGHT_FEATURE_RE = /\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi;
const KEEP_DARK_QUERY_RE = /\b(?:not|or)\b/i;

function rewriteSchemeMedium(item: string): string | null {
  const next = LIGHT_SCHEME_RE.test(item)
    ? item.replace(LIGHT_FEATURE_RE, "(min-width: 0px)")
    : item;
  if (!DARK_SCHEME_RE.test(next)) return next;
  return KEEP_DARK_QUERY_RE.test(next) ? next.replace(DARK_FEATURE_RE, "(max-width: 0px)") : null;
}

function neutralizeMediaList(media: MediaList): boolean {
  const nextItems: Array<string> = [];
  let changed = false;
  for (const item of Array.from(media)) {
    const next = rewriteSchemeMedium(item);
    if (next === null) {
      changed = true;
    } else {
      if (next !== item) changed = true;
      nextItems.push(next);
    }
  }
  if (nextItems.length === 0) return true;
  if (changed) media.mediaText = nextItems.join(", ");
  return false;
}

function stripDarkMediaRules(group: CSSStyleSheet | CSSGroupingRule): void {
  let rules: CSSRuleList | undefined;
  try {
    rules = group.cssRules;
  } catch {
    return;
  }
  if (rules === undefined) return;
  for (let i = rules.length - 1; i >= 0; i -= 1) {
    const rule = rules[i];
    if (rule === undefined) continue;
    if (isMediaRule(rule)) {
      if (neutralizeMediaList(rule.media)) group.deleteRule(i);
      else stripDarkMediaRules(rule);
    } else if (isGroupingRule(rule)) {
      stripDarkMediaRules(rule);
    }
  }
}

/** Disables dark-mode media queries while keeping light-mode and responsive branches intact. */
export function disableDarkMediaQueries(doc: Document): void {
  for (const sheet of doc.styleSheets) {
    if (sheet.media.length > 0 && neutralizeMediaList(sheet.media)) sheet.disabled = true;
    else stripDarkMediaRules(sheet);
  }
}

const HEIGHT_MEDIA_RE = /\b(?:(?:min-|max-)?(?:height|aspect-ratio)|orientation)\b/i;

function rulesHaveHeightMedia(rules: CSSRuleList): boolean {
  for (const rule of rules) {
    if (isMediaRule(rule)) {
      if (HEIGHT_MEDIA_RE.test(rule.media.mediaText) || rulesHaveHeightMedia(rule.cssRules)) {
        return true;
      }
    } else if (isGroupingRule(rule) && rulesHaveHeightMedia(rule.cssRules)) {
      return true;
    }
  }
  return false;
}

/** Whether any active stylesheet uses a viewport height or aspect-ratio `@media` query. */
export function hasHeightMediaQuery(doc: Document): boolean {
  for (const sheet of doc.styleSheets) {
    if (sheet.disabled) continue;
    if (HEIGHT_MEDIA_RE.test(sheet.media.mediaText)) return true;
    try {
      if (rulesHaveHeightMedia(sheet.cssRules)) return true;
    } catch {
      continue;
    }
  }
  return false;
}

function walkRuleList(
  rules: CSSRuleList,
  view: Window,
  parentSel: string,
  visit: (selectorText: string) => void,
): void {
  for (const rule of rules) {
    if (isStyleRule(rule)) {
      const effectiveSel = combineNestedSelector(parentSel, rule.selectorText);
      visit(effectiveSel);
      const nested = (rule as CSSStyleRule & { readonly cssRules?: CSSRuleList }).cssRules;
      if (nested !== undefined && nested.length > 0)
        walkRuleList(nested, view, effectiveSel, visit);
    } else if (isMediaRule(rule)) {
      if (view.matchMedia(rule.media.mediaText).matches) {
        walkRuleList(rule.cssRules, view, parentSel, visit);
      }
    } else if (isSupportsRule(rule)) {
      if (supportsCondition(rule.conditionText))
        walkRuleList(rule.cssRules, view, parentSel, visit);
    } else if (isGroupingRule(rule)) {
      walkRuleList(rule.cssRules, view, parentSel, visit);
    }
  }
}

/** Elements targeted by author `::first-letter` or `::first-line` stylesheet rules. */
export interface TypoPseudos {
  readonly firstLetter: ReadonlySet<Element>;
  readonly firstLine: ReadonlySet<Element>;
}

const FIRST_LETTER_RE = /::?first-letter\b/i;
const FIRST_LINE_RE = /::?first-line\b/i;
const STRIP_TYPO_PSEUDO_RE = /::?first-(?:letter|line)\b/gi;
const TRAILING_PSEUDO_RE = /::[\w-]+$/i;

function addPseudoTargets(
  doc: Document,
  selectorText: string,
  pattern: RegExp,
  out: Set<Element>,
): void {
  for (const raw of splitSelectorList(selectorText)) {
    if (!pattern.test(raw)) continue;
    const stripped = raw.trim().replace(STRIP_TYPO_PSEUDO_RE, "").replace(TRAILING_PSEUDO_RE, "");
    const clean = stripped.trim();
    let base = clean === "" ? "*" : clean;
    if (clean !== "" && /[\s>+~]$/.test(stripped)) base = `${clean} *`;
    try {
      for (const el of doc.querySelectorAll(base)) out.add(el);
    } catch {
      continue;
    }
  }
}

/** Collects elements matched by author `::first-letter` and `::first-line` rules. */
export function collectTypoPseudoElements(doc: Document): TypoPseudos {
  const view = doc.defaultView;
  const out = { firstLetter: new Set<Element>(), firstLine: new Set<Element>() };
  if (view === null) return out;
  for (const sheet of doc.styleSheets) {
    if (sheet.disabled) continue;
    try {
      walkRuleList(sheet.cssRules, view, "", (selectorText) => {
        if (FIRST_LETTER_RE.test(selectorText)) {
          addPseudoTargets(doc, selectorText, FIRST_LETTER_RE, out.firstLetter);
        }
        if (FIRST_LINE_RE.test(selectorText)) {
          addPseudoTargets(doc, selectorText, FIRST_LINE_RE, out.firstLine);
        }
      });
    } catch {
      continue;
    }
  }
  return out;
}
