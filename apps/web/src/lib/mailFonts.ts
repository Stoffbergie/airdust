const FONT_URL_RE = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/gi;

/** The app's own `@font-face` rules and the CSP sources needed to load them inside a mail frame. */
export interface HostFonts {
  readonly css: string;
  readonly allowedSources: ReadonlyArray<string>;
}

function unquoteFont(family: string): string {
  return family
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .toLowerCase();
}

function resolveFontUrls(cssText: string, base: string, allowed: Set<string>): string | null {
  let valid = true;
  const rewritten = cssText.replace(
    FONT_URL_RE,
    (_match, dbl?: string, sgl?: string, bare?: string) => {
      const raw = dbl ?? sgl ?? bare ?? "";
      let resolved: URL;
      try {
        resolved = new URL(raw, base);
      } catch {
        valid = false;
        return "";
      }
      if (resolved.protocol === "data:") return `url("${resolved.href}")`;
      if (resolved.origin !== window.location.origin || /[\s;"']/.test(resolved.href)) {
        valid = false;
        return "";
      }
      const source =
        resolved.origin !== "null" ? `${resolved.origin}${resolved.pathname}` : resolved.protocol;
      allowed.add(source);
      return `url("${resolved.href}")`;
    },
  );
  return valid ? rewritten : null;
}

function collectSheetFonts(
  sheet: CSSStyleSheet,
  wanted: ReadonlySet<string>,
  rulesOut: Array<string>,
  allowed: Set<string>,
): void {
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    return;
  }
  const base = sheet.href ?? document.baseURI;
  for (const rule of Array.from(rules)) {
    if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
    const face = rule as CSSFontFaceRule;
    if (!wanted.has(unquoteFont(face.style.getPropertyValue("font-family")))) continue;
    const rewritten = resolveFontUrls(face.cssText, base, allowed);
    if (rewritten !== null) rulesOut.push(rewritten);
  }
}

/** Collects `@font-face` rules from the app stylesheets matching `fontFamily` for the mail frame. */
export function readHostFonts(fontFamily: string): HostFonts {
  const wanted = new Set(fontFamily.split(",").map(unquoteFont));
  const rules: Array<string> = [];
  const allowed = new Set<string>();
  for (const sheet of Array.from(document.styleSheets)) {
    collectSheetFonts(sheet, wanted, rules, allowed);
  }
  return { css: rules.join("\n"), allowedSources: [...allowed] };
}
