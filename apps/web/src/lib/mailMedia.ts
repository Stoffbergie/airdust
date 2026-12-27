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

function isMediaRule(rule: CSSRule): rule is CSSMediaRule {
  return "media" in rule && "cssRules" in rule;
}

function isGroupingRule(rule: CSSRule): rule is CSSGroupingRule {
  return "cssRules" in rule;
}

function stripDarkMediaRules(group: CSSStyleSheet | CSSGroupingRule): void {
  const rules = group.cssRules;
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

function listMediaQueries(group: CSSStyleSheet | CSSGroupingRule): ReadonlyArray<string> {
  return Array.from(group.cssRules)
    .filter(isGroupingRule)
    .flatMap((rule) => [
      ...(isMediaRule(rule) ? [rule.media.mediaText] : []),
      ...listMediaQueries(rule),
    ]);
}

/** Tells apart the layouts that a mail has for different sizes of the pane. */
export function readMailLayout(doc: Document): string {
  const queries = Array.from(doc.styleSheets).flatMap((sheet) => [
    sheet.media.mediaText,
    ...listMediaQueries(sheet),
  ]);
  return queries.map((query) => doc.defaultView?.matchMedia(query).matches).join();
}

/** Disables dark-mode media queries while keeping light-mode and responsive branches intact. */
export function disableDarkMediaQueries(doc: Document): void {
  for (const sheet of doc.styleSheets) {
    if (sheet.media.length > 0 && neutralizeMediaList(sheet.media)) sheet.disabled = true;
    else stripDarkMediaRules(sheet);
  }
}
