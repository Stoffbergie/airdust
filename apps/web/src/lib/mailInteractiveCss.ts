import {
  animationNamesMatchPaint,
  collectActiveKeyframes,
  hasActiveAnimatedBackground,
  type KeyframeKind,
} from "./mailAnimatedCss.ts";
import {
  combineNestedSelector,
  containerHeader,
  filterByConditionWrappers,
  isContainerRule,
  isGroupingRule,
  isMediaRule,
  isNestedDeclRule,
  isScopeRule,
  isStyleRule,
  isSupportsRule,
  queryProbeHits,
  splitSelectorList,
  supportsCondition,
} from "./mailCssRules.ts";
import {
  type BgDeclFlags,
  type BgVarConsumers,
  classifyBackgroundDecl,
  collectBackgroundCustomProps,
  type MatchTarget,
  matchesPaintSwap,
  pseudoGeneratesBox,
} from "./mailInteractiveBg.ts";
import {
  extractTargetPseudo,
  hasInteractivePseudo,
  isVisibleOrRevealable,
  type RevealedSets,
  ruleRevealsDisplay,
  ruleRevealsVisibility,
  stripInteractiveForProbe,
  stripScopeSelector,
} from "./mailInteractiveReveal.ts";

interface InteractiveState {
  readonly doc: Document;
  readonly view: Window;
  readonly bgVars: BgVarConsumers;
  readonly keyframes: ReadonlyMap<string, KeyframeKind>;
  readonly revealed: RevealedSets;
  readonly parentSel: string;
  readonly wrappers: ReadonlyArray<string>;
  readonly scopeStart: string | null;
  readonly implicitScopeRoot: Element | null;
  readonly scopeInteractive: boolean;
}

function matchesAnimatedSwap(el: Element, target: MatchTarget, state: InteractiveState): boolean {
  if (target.flags.animNames === "") return false;
  if (!pseudoGeneratesBox(el, target.pseudo, target.ruleStyle, state.view)) return false;
  const resting =
    target.pseudo === null
      ? state.view.getComputedStyle(el)
      : state.view.getComputedStyle(el, target.pseudo);
  return animationNamesMatchPaint(
    target.flags.animNames,
    resting,
    target.pseudo === null ? el : undefined,
    state.keyframes,
  );
}

function elementQualifies(el: Element, target: MatchTarget, state: InteractiveState): boolean {
  const isHtmlForVars = el === state.doc.documentElement && target.flags.varNames.length > 0;
  if (!isHtmlForVars && !state.doc.body.contains(el)) return false;
  if (state.implicitScopeRoot !== null && !state.implicitScopeRoot.contains(el)) return false;
  if (!isHtmlForVars && !isVisibleOrRevealable(el, target.ruleStyle, state.revealed, state.view)) {
    return false;
  }
  return (
    matchesPaintSwap(el, target, state.view, state.bgVars) ||
    (!isHtmlForVars && matchesAnimatedSwap(el, target, state))
  );
}

function branchMatchesInteractive(
  branch: string,
  flags: BgDeclFlags,
  ruleStyle: CSSStyleDeclaration | null,
  state: InteractiveState,
): boolean {
  const { base, pseudo } = extractTargetPseudo(branch);
  const probe = stripInteractiveForProbe(base, state.scopeStart, state.implicitScopeRoot !== null);
  if (probe === "") return false;
  const hits = queryProbeHits(
    state.doc,
    probe,
    state.scopeStart === null ? state.implicitScopeRoot : null,
  );
  if (hits === null) return flags.paint || flags.shadow || flags.varNames.length > 0;
  const target: MatchTarget = { pseudo, flags, ruleStyle };
  const candidates = hits.filter((el) => elementQualifies(el, target, state));
  if (candidates.length === 0) return false;
  return (
    filterByConditionWrappers(state.doc, state.view, candidates, {
      wrappers: state.wrappers,
      scopeRoot: state.implicitScopeRoot,
    }).length > 0
  );
}

function buildScopeHeader(start: string, end: string, scopeRoot: Element | null): string {
  if (start !== "") return end !== "" ? `@scope (${start}) to (${end})` : `@scope (${start})`;
  if (end === "") return scopeRoot !== null ? '@scope ([data-airdust-scope="1"])' : "";
  return scopeRoot !== null
    ? `@scope ([data-airdust-scope="1"]) to (${end})`
    : `@scope to (${end})`;
}

function resolveScopeEnd(rawEnd: string, start: string, root: Element | null): string {
  if (rawEnd === "" || hasInteractivePseudo(rawEnd)) return "";
  return stripScopeSelector(rawEnd, start !== "" ? start : null, start === "" && root !== null);
}

function scopeState(rule: CSSGroupingRule, state: InteractiveState): InteractiveState {
  const sRule = rule as CSSGroupingRule & {
    readonly start?: string | null;
    readonly end?: string | null;
  };
  const rawStart = sRule.start?.trim() ?? "";
  const rawEnd = sRule.end?.trim() ?? "";
  const start = stripScopeSelector(rawStart, state.scopeStart, state.implicitScopeRoot !== null);
  const owner = rule.parentStyleSheet?.ownerNode?.parentElement ?? null;
  const implicitScopeRoot =
    start === "" ? (owner ?? state.implicitScopeRoot) : state.implicitScopeRoot;
  const end = resolveScopeEnd(rawEnd, start, implicitScopeRoot);
  const header = buildScopeHeader(start, end, implicitScopeRoot);
  const interactive =
    state.scopeInteractive || hasInteractivePseudo(rawStart) || hasInteractivePseudo(rawEnd);
  return {
    ...state,
    wrappers: header !== "" ? [...state.wrappers, header] : state.wrappers,
    scopeStart: start !== "" ? start : null,
    implicitScopeRoot,
    scopeInteractive: interactive,
  };
}

type DeclVisitor = (
  effectiveSel: string,
  style: CSSStyleDeclaration,
  state: InteractiveState,
) => boolean;

function recordRevealedBranch(
  branch: string,
  showDisp: boolean,
  showVis: boolean,
  state: InteractiveState,
): void {
  const { base, pseudo } = extractTargetPseudo(branch);
  if (pseudo !== null) return;
  const probe = stripInteractiveForProbe(base, state.scopeStart, state.implicitScopeRoot !== null);
  if (probe === "") return;
  const hits = queryProbeHits(
    state.doc,
    probe,
    state.scopeStart === null ? state.implicitScopeRoot : null,
  );
  if (hits === null || hits.length === 0) return;
  const scoped = filterByConditionWrappers(state.doc, state.view, hits, {
    wrappers: state.wrappers,
    scopeRoot: state.implicitScopeRoot,
  });
  for (const el of scoped) {
    if (!state.doc.body.contains(el)) continue;
    if (state.implicitScopeRoot !== null && !state.implicitScopeRoot.contains(el)) continue;
    if (showDisp) state.revealed.display.add(el);
    if (showVis) state.revealed.visibility.add(el);
  }
}

function recordRevealedDecl(
  effectiveSel: string,
  style: CSSStyleDeclaration,
  state: InteractiveState,
): boolean {
  const showDisp = ruleRevealsDisplay(style);
  const showVis = ruleRevealsVisibility(style);
  if (!showDisp && !showVis) return false;
  for (const branch of splitSelectorList(effectiveSel)) {
    if (state.scopeInteractive || hasInteractivePseudo(branch)) {
      recordRevealedBranch(branch, showDisp, showVis, state);
    }
  }
  return false;
}

function checkSelectorDecls(
  effectiveSel: string,
  style: CSSStyleDeclaration,
  state: InteractiveState,
): boolean {
  const flags = classifyBackgroundDecl(style, state.bgVars);
  if (flags === null) return false;
  for (const branch of splitSelectorList(effectiveSel)) {
    if (
      (state.scopeInteractive || hasInteractivePseudo(branch)) &&
      branchMatchesInteractive(branch, flags, style, state)
    ) {
      return true;
    }
  }
  return false;
}

function walkStyleRule(rule: CSSStyleRule, state: InteractiveState, onDecl: DeclVisitor): boolean {
  const effectiveSel = combineNestedSelector(state.parentSel, rule.selectorText);
  if (onDecl(effectiveSel, rule.style, state)) return true;
  const nested = (rule as CSSStyleRule & { readonly cssRules?: CSSRuleList }).cssRules;
  if (nested === undefined || nested.length === 0) return false;
  return walkActiveRules(nested, { ...state, parentSel: effectiveSel }, onDecl);
}

function walkGroupRule(
  rule: CSSGroupingRule,
  state: InteractiveState,
  onDecl: DeclVisitor,
): boolean {
  if (isMediaRule(rule) && !state.view.matchMedia(rule.media.mediaText).matches) return false;
  if (isSupportsRule(rule) && !supportsCondition(rule.conditionText)) return false;
  if (isContainerRule(rule)) {
    return walkActiveRules(
      rule.cssRules,
      { ...state, wrappers: [...state.wrappers, containerHeader(rule)] },
      onDecl,
    );
  }
  if (isScopeRule(rule)) return walkActiveRules(rule.cssRules, scopeState(rule, state), onDecl);
  return walkActiveRules(rule.cssRules, state, onDecl);
}

function walkActiveRules(
  rules: CSSRuleList,
  state: InteractiveState,
  onDecl: DeclVisitor,
): boolean {
  for (const rule of rules) {
    if (isStyleRule(rule)) {
      if (walkStyleRule(rule, state, onDecl)) return true;
    } else if (isNestedDeclRule(rule)) {
      const sel = state.parentSel || state.scopeStart || "";
      if (sel !== "" && onDecl(sel, rule.style, state)) return true;
    } else if (isGroupingRule(rule)) {
      if (walkGroupRule(rule, state, onDecl)) return true;
    }
  }
  return false;
}

function walkAllSheets(state: InteractiveState, onDecl: DeclVisitor): boolean {
  for (const sheet of state.doc.styleSheets) {
    if (sheet.disabled) continue;
    if (sheet.media.length > 0 && !state.view.matchMedia(sheet.media.mediaText).matches) continue;
    try {
      if (walkActiveRules(sheet.cssRules, state, onDecl)) return true;
    } catch {
      continue;
    }
  }
  return false;
}

/** Whether the document contains active interactive or animated CSS rules that swap backgrounds. */
export function hasInteractiveBackgroundCss(doc: Document): boolean {
  const view = doc.defaultView;
  if (view === null) return false;
  const bgVars = collectBackgroundCustomProps(doc, view);
  const keyframes = collectActiveKeyframes(doc, view, bgVars);
  if (hasActiveAnimatedBackground(doc, view, keyframes)) return true;
  const state: InteractiveState = {
    doc,
    view,
    bgVars,
    keyframes,
    revealed: { display: new Set(), visibility: new Set() },
    parentSel: "",
    wrappers: [],
    scopeStart: null,
    implicitScopeRoot: null,
    scopeInteractive: false,
  };
  walkAllSheets(state, recordRevealedDecl);
  return walkAllSheets(state, checkSelectorDecls);
}
