import {
  combineNestedSelector,
  isGroupingRule,
  isMediaRule,
  isNestedDeclRule,
  isStyleRule,
  isSupportsRule,
  splitSelectorList,
  supportsCondition,
} from "./mailCssRules.ts";

const VAR_PROP_RE = /\bvar\(\s*(--[\w-]+)/gi;
const BG_VAR_PROPS = ["background", "background-color", "background-image", "box-shadow"] as const;
const STRIP_PSEUDO_EL_RE = /::?(?:before|after|first-letter|first-line|marker)\b/gi;

export type BgVarConsumers = ReadonlyMap<string, ReadonlySet<Element>>;

function collectVarNames(raw: string, out: Set<string>): void {
  if (!raw.includes("--")) return;
  VAR_PROP_RE.lastIndex = 0;
  for (let m = VAR_PROP_RE.exec(raw); m !== null; m = VAR_PROP_RE.exec(raw)) {
    const name = m[1];
    if (name !== undefined) out.add(name);
  }
}

function addMapSet<K, V>(map: Map<K, Set<V>>, key: K, value: V): void {
  let set = map.get(key);
  if (set === undefined) {
    set = new Set<V>();
    map.set(key, set);
  }
  set.add(value);
}

interface VarScan {
  readonly doc: Document;
  readonly view: Window;
  readonly consumers: Map<string, Set<Element>>;
  readonly deps: Map<string, Set<string>>;
}

function recordCustomPropEdges(style: CSSStyleDeclaration, deps: Map<string, Set<string>>): void {
  for (let i = 0; i < style.length; i += 1) {
    const prop = style[i];
    if (prop === undefined || !prop.startsWith("--")) continue;
    const refs = new Set<string>();
    collectVarNames(style.getPropertyValue(prop), refs);
    for (const ref of refs) addMapSet(deps, prop, ref);
  }
}

function directBgVarNames(style: CSSStyleDeclaration): Set<string> {
  const vars = new Set<string>();
  for (const prop of BG_VAR_PROPS) collectVarNames(style.getPropertyValue(prop), vars);
  return vars;
}

function queryRuleElements(doc: Document, selector: string): Array<Element> {
  const matched = new Set<Element>();
  for (const branch of splitSelectorList(selector)) {
    const stripped = branch.trim().replace(STRIP_PSEUDO_EL_RE, "");
    const clean = stripped.trim();
    let probe = clean === "" ? "*" : clean;
    if (clean !== "" && /[\s>+~]$/.test(stripped)) probe = `${clean} *`;
    try {
      for (const el of doc.querySelectorAll(probe)) matched.add(el);
    } catch {
      continue;
    }
  }
  return [...matched];
}

function recordDeclVars(selector: string, style: CSSStyleDeclaration, scan: VarScan): void {
  recordCustomPropEdges(style, scan.deps);
  const direct = directBgVarNames(style);
  if (direct.size === 0 || selector === "") return;
  const targets = queryRuleElements(scan.doc, selector);
  for (const name of direct) {
    for (const el of targets) addMapSet(scan.consumers, name, el);
  }
}

function walkVarRules(rules: CSSRuleList, parentSel: string, scan: VarScan): void {
  for (const rule of rules) {
    if (isStyleRule(rule)) {
      const sel = combineNestedSelector(parentSel, rule.selectorText);
      recordDeclVars(sel, rule.style, scan);
      const nested = (rule as CSSStyleRule & { readonly cssRules?: CSSRuleList }).cssRules;
      if (nested !== undefined && nested.length > 0) walkVarRules(nested, sel, scan);
    } else if (isNestedDeclRule(rule)) {
      recordDeclVars(parentSel, rule.style, scan);
    } else if (isGroupingRule(rule)) {
      if (isMediaRule(rule) && !scan.view.matchMedia(rule.media.mediaText).matches) continue;
      if (isSupportsRule(rule) && !supportsCondition(rule.conditionText)) continue;
      walkVarRules(rule.cssRules, parentSel, scan);
    }
  }
}

function propagateTransitiveConsumers(
  consumers: Map<string, Set<Element>>,
  deps: ReadonlyMap<string, ReadonlySet<string>>,
): void {
  const queue = [...consumers.keys()];
  while (queue.length > 0) {
    const prop = queue.shift();
    if (prop === undefined) continue;
    const propConsumers = consumers.get(prop);
    const propDeps = deps.get(prop);
    if (propConsumers === undefined || propDeps === undefined) continue;
    for (const dep of propDeps) {
      let target = consumers.get(dep);
      if (target === undefined) {
        target = new Set<Element>();
        consumers.set(dep, target);
      }
      const before = target.size;
      for (const el of propConsumers) target.add(el);
      if (target.size > before) queue.push(dep);
    }
  }
}

/** Maps background/shadow custom properties (including transitive chains) to consuming elements. */
export function collectBackgroundCustomProps(doc: Document, view: Window): BgVarConsumers {
  const scan: VarScan = { doc, view, consumers: new Map(), deps: new Map() };
  for (const sheet of doc.styleSheets) {
    if (sheet.disabled) continue;
    try {
      walkVarRules(sheet.cssRules, "", scan);
    } catch {
      continue;
    }
  }
  for (const el of doc.querySelectorAll("[style]")) {
    const inline = (el as Element & { readonly style?: CSSStyleDeclaration }).style;
    if (inline === undefined) continue;
    recordCustomPropEdges(inline, scan.deps);
    for (const name of directBgVarNames(inline)) addMapSet(scan.consumers, name, el);
  }
  propagateTransitiveConsumers(scan.consumers, scan.deps);
  return scan.consumers;
}
