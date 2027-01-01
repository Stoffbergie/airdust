export interface PastedText {
  readonly kind: "text";
  readonly text: string;
}

export interface PastedElement {
  readonly kind: "element";
  readonly tag: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly children: Array<PastedNode>;
  readonly parent: PastedElement | undefined;
}

export type PastedNode = PastedText | PastedElement;

const VOID_TAGS = new Set(
  "AREA BASE BR COL EMBED HR IMG INPUT LINK META PARAM SOURCE TRACK WBR".split(" "),
);
const RAW_TEXT_TAGS = new Set(["NOSCRIPT", "SCRIPT", "STYLE", "TEXTAREA", "TITLE"]);
const P_CLOSERS = new Set(
  "ADDRESS ARTICLE ASIDE BLOCKQUOTE DIV DL FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR MAIN NAV OL P PRE SECTION TABLE UL".split(
    " ",
  ),
);
const TABLE_SECTIONS = new Set(["TBODY", "TFOOT", "THEAD"]);
const ENTITY_PAIRS =
  "amp:& lt:< gt:> quot:\" apos:' nbsp:\u00a0 iexcl:\u00a1 cent:\u00a2 pound:\u00a3 curren:\u00a4 yen:\u00a5 brvbar:\u00a6 sect:\u00a7 uml:\u00a8 copy:\u00a9 ordf:\u00aa laquo:\u00ab not:\u00ac shy:\u00ad reg:\u00ae macr:\u00af deg:\u00b0 plusmn:\u00b1 sup2:\u00b2 sup3:\u00b3 acute:\u00b4 micro:\u00b5 para:\u00b6 middot:\u00b7 cedil:\u00b8 sup1:\u00b9 ordm:\u00ba raquo:\u00bb frac14:\u00bc frac12:\u00bd frac34:\u00be iquest:\u00bf Agrave:\u00c0 Aacute:\u00c1 Acirc:\u00c2 Atilde:\u00c3 Auml:\u00c4 Aring:\u00c5 AElig:\u00c6 Ccedil:\u00c7 Egrave:\u00c8 Eacute:\u00c9 Ecirc:\u00ca Euml:\u00cb Igrave:\u00cc Iacute:\u00cd Icirc:\u00ce Iuml:\u00cf ETH:\u00d0 Ntilde:\u00d1 Ograve:\u00d2 Oacute:\u00d3 Ocirc:\u00d4 Otilde:\u00d5 Ouml:\u00d6 times:\u00d7 Oslash:\u00d8 Ugrave:\u00d9 Uacute:\u00da Ucirc:\u00db Uuml:\u00dc Yacute:\u00dd THORN:\u00de szlig:\u00df agrave:\u00e0 aacute:\u00e1 acirc:\u00e2 atilde:\u00e3 auml:\u00e4 aring:\u00e5 aelig:\u00e6 ccedil:\u00e7 egrave:\u00e8 eacute:\u00e9 ecirc:\u00ea euml:\u00eb igrave:\u00ec iacute:\u00ed icirc:\u00ee iuml:\u00ef eth:\u00f0 ntilde:\u00f1 ograve:\u00f2 oacute:\u00f3 ocirc:\u00f4 otilde:\u00f5 ouml:\u00f6 divide:\u00f7 oslash:\u00f8 ugrave:\u00f9 uacute:\u00fa ucirc:\u00fb uuml:\u00fc yacute:\u00fd thorn:\u00fe yuml:\u00ff OElig:\u0152 oelig:\u0153 Scaron:\u0160 scaron:\u0161 Yuml:\u0178 ensp:\u2002 emsp:\u2003 thinsp:\u2009 ndash:\u2013 mdash:\u2014 lsquo:\u2018 rsquo:\u2019 sbquo:\u201a ldquo:\u201c rdquo:\u201d bdquo:\u201e dagger:\u2020 Dagger:\u2021 bull:\u2022 hellip:\u2026 permil:\u2030 prime:\u2032 Prime:\u2033 lsaquo:\u2039 rsaquo:\u203a euro:\u20ac trade:\u2122 larr:\u2190 uarr:\u2191 rarr:\u2192 darr:\u2193 harr:\u2194 ne:\u2260 le:\u2264 ge:\u2265 approx:\u2248 infin:\u221e";
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map(
  ENTITY_PAIRS.split(" ").map((entry) => {
    const colon = entry.indexOf(":");
    return [entry.slice(0, colon), entry.slice(colon + 1)] as const;
  }),
);

function decodeCodePoint(raw: string, radix: number): string {
  const code = Number.parseInt(raw, radix);
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "\ufffd";
  return String.fromCodePoint(code);
}

function decodeEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replaceAll(
    /&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-z][a-z0-9]*));/gi,
    (match, hex, dec, name) => {
      if (typeof hex === "string") return decodeCodePoint(hex, 16);
      if (typeof dec === "string") return decodeCodePoint(dec, 10);
      if (typeof name === "string") {
        return NAMED_ENTITIES.get(name) ?? NAMED_ENTITIES.get(name.toLowerCase()) ?? match;
      }
      return match;
    },
  );
}

function isSpace(char: string | undefined): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";
}

function skipSpaces(html: string, pos: number): number {
  let index = pos;
  while (index < html.length && isSpace(html[index])) index += 1;
  return index;
}

function readAttrName(
  html: string,
  start: number,
): { readonly name: string; readonly next: number } {
  let index = start;
  while (index < html.length) {
    const ch = html[index];
    if (ch === undefined || isSpace(ch) || ch === "=" || ch === ">" || ch === "/") break;
    index += 1;
  }
  return { name: html.slice(start, index).toLowerCase(), next: index };
}

function readAttrValue(
  html: string,
  start: number,
): { readonly value: string; readonly next: number } {
  const quote = html[start];
  if (quote === '"' || quote === "'") {
    const end = html.indexOf(quote, start + 1);
    if (end === -1) return { value: decodeEntities(html.slice(start + 1)), next: html.length };
    return { value: decodeEntities(html.slice(start + 1, end)), next: end + 1 };
  }
  let index = start;
  while (index < html.length) {
    const ch = html[index];
    if (ch === undefined || isSpace(ch) || ch === ">") break;
    index += 1;
  }
  return { value: decodeEntities(html.slice(start, index)), next: index };
}

function parseAttributes(
  html: string,
  start: number,
): { readonly attrs: Map<string, string>; readonly next: number; readonly isSelfClosing: boolean } {
  const attrs = new Map<string, string>();
  let index = start;
  let isSelfClosing = false;
  while (index < html.length) {
    index = skipSpaces(html, index);
    const ch = html[index];
    if (ch === undefined || ch === ">") {
      return { attrs, next: Math.min(index + 1, html.length), isSelfClosing };
    }
    if (ch === "/") {
      isSelfClosing = true;
      index += 1;
      continue;
    }
    const { name, next: afterName } = readAttrName(html, index);
    if (name === "") {
      index += 1;
      continue;
    }
    index = skipSpaces(html, afterName);
    if (html[index] !== "=") {
      attrs.set(name, "");
      continue;
    }
    const { value, next } = readAttrValue(html, skipSpaces(html, index + 1));
    attrs.set(name, value);
    index = next;
  }
  return { attrs, next: index, isSelfClosing };
}

function popMatching(
  stack: Array<PastedElement>,
  targets: ReadonlySet<string>,
  stops: ReadonlySet<string>,
): void {
  for (let i = stack.length - 1; i > 0; i -= 1) {
    const tag = stack[i]!.tag;
    if (targets.has(tag)) {
      stack.length = i;
      return;
    }
    if (stops.has(tag)) return;
  }
}

function closeImplicit(stack: Array<PastedElement>, tag: string): void {
  if (P_CLOSERS.has(tag)) {
    popMatching(stack, new Set(["P"]), new Set(["BLOCKQUOTE", "LI", "TABLE", "TD", "TH"]));
  }
  if (tag === "LI") popMatching(stack, new Set(["LI"]), new Set(["OL", "TABLE", "UL"]));
  else if (tag === "DD" || tag === "DT") {
    popMatching(stack, new Set(["DD", "DT"]), new Set(["DL"]));
  } else if (tag === "TD" || tag === "TH") {
    popMatching(stack, new Set(["TD", "TH"]), new Set(["TABLE", "TR"]));
  } else if (tag === "TR") {
    popMatching(stack, new Set(["TR"]), new Set(["TABLE", "TBODY", "TFOOT", "THEAD"]));
  } else if (TABLE_SECTIONS.has(tag)) popMatching(stack, TABLE_SECTIONS, new Set(["TABLE"]));
}

function closeTag(stack: Array<PastedElement>, tag: string): void {
  for (let i = stack.length - 1; i > 0; i -= 1) {
    if (stack[i]!.tag === tag) {
      stack.length = i;
      return;
    }
  }
}

function skipCommentOrDeclaration(html: string, start: number): number {
  if (html.startsWith("<!--", start)) {
    const end = html.indexOf("-->", start + 4);
    return end === -1 ? html.length : end + 3;
  }
  const end = html.indexOf(">", start + 1);
  return end === -1 ? html.length : end + 1;
}

function findRawEnd(html: string, start: number, tag: string): number {
  let search = start;
  while (search < html.length) {
    const found = html.indexOf("</", search);
    if (found === -1) return html.length;
    const nameEnd = found + 2 + tag.length;
    const after = html[nameEnd];
    if (
      html.slice(found + 2, nameEnd).toUpperCase() === tag &&
      (after === ">" || isSpace(after) || after === "/")
    ) {
      const end = html.indexOf(">", nameEnd);
      return end === -1 ? html.length : end + 1;
    }
    search = found + 2;
  }
  return html.length;
}

function readTagName(html: string, start: number): { readonly tag: string; readonly next: number } {
  let index = start;
  while (index < html.length && /[a-z0-9:-]/i.test(html[index] ?? "")) index += 1;
  return { tag: html.slice(start, index).toUpperCase(), next: index };
}

function appendText(parent: PastedElement, raw: string): void {
  const text = decodeEntities(raw);
  if (text !== "") parent.children.push({ kind: "text", text });
}

function readOpenTag(html: string, pos: number, stack: Array<PastedElement>): number {
  const { tag, next: afterName } = readTagName(html, pos + 1);
  const { attrs, next, isSelfClosing } = parseAttributes(html, afterName);
  if (RAW_TEXT_TAGS.has(tag)) return isSelfClosing ? next : findRawEnd(html, next, tag);
  closeImplicit(stack, tag);
  const parent = stack.at(-1)!;
  const element: PastedElement = { kind: "element", tag, attrs, children: [], parent };
  parent.children.push(element);
  if (!isSelfClosing && !VOID_TAGS.has(tag)) stack.push(element);
  return next;
}

function readClosingTag(html: string, pos: number, stack: Array<PastedElement>): number {
  const { tag, next: afterName } = readTagName(html, pos + 2);
  const end = html.indexOf(">", afterName);
  if (tag !== "") closeTag(stack, tag);
  return end === -1 ? html.length : end + 1;
}

/** Parses pasted markup into a plain tree without creating a browser document. */
export function parsePastedHtml(html: string): PastedElement {
  const root: PastedElement = {
    kind: "element",
    tag: "ROOT",
    attrs: new Map(),
    children: [],
    parent: undefined,
  };
  const stack: Array<PastedElement> = [root];
  let pos = 0;
  while (pos < html.length) {
    const nextTag = html.indexOf("<", pos);
    if (nextTag === -1) {
      appendText(stack.at(-1)!, html.slice(pos));
      break;
    }
    if (nextTag > pos) appendText(stack.at(-1)!, html.slice(pos, nextTag));
    const ahead = html[nextTag + 1];
    if (ahead === "!" || ahead === "?") {
      pos = skipCommentOrDeclaration(html, nextTag);
    } else if (ahead === "/" && /[a-z]/i.test(html[nextTag + 2] ?? "")) {
      pos = readClosingTag(html, nextTag, stack);
    } else if (ahead !== undefined && /[a-z]/i.test(ahead)) {
      pos = readOpenTag(html, nextTag, stack);
    } else {
      appendText(stack.at(-1)!, "<");
      pos = nextTag + 1;
    }
  }
  return root;
}

/** Reads one declaration from an element's inline style attribute. */
export function readInlineStyle(element: PastedElement, property: string): string {
  const raw = element.attrs.get("style");
  if (raw === undefined || raw === "") return "";
  const target = property.toLowerCase();
  let found = "";
  for (const part of raw.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    if (part.slice(0, colon).trim().toLowerCase() !== target) continue;
    found = part
      .slice(colon + 1)
      .replace(/\s*!important\s*$/i, "")
      .trim();
  }
  return found;
}

/** Tells whether an element contains any descendant with the given uppercase tag name. */
export function hasDescendantTag(element: PastedElement, tag: string): boolean {
  for (const child of element.children) {
    if (child.kind !== "element") continue;
    if (child.tag === tag || hasDescendantTag(child, tag)) return true;
  }
  return false;
}
