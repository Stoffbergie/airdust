const INVISIBLE_CHARS = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu;
const UNSPACED_SCRIPT_CHARS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
const ASCII_ONLY = /^[\n\r\t -~]*$/;
const BEYOND_ASCII_RUN = /[\u0080-\uffff](?:[ \u0080-\uffff]*[\u0080-\uffff])?/g;
const ASCII_SEPARATORS = /[\0-/:-`{-\u007f]+/g;
const OPTIONAL_MARKS =
  /[\u0300-\u0344\u0346-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\ufe0e\ufe0f]/g;
const ACCENTED_SCRIPT_CHARS = /[\p{Script=Greek}\p{Script=Cyrillic}]/gu;
const CURLY_SINGLE_QUOTES = /[\u2018-\u201b\u02bc]/g;
const CURLY_DOUBLE_QUOTES = /[\u201c-\u201f]/g;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const MIN_PREFIX_LENGTH = 2;

/** One word or quoted phrase typed into search. */
export interface SearchTerm {
  readonly text: string;
  readonly isPhrase: boolean;
}

/**
 * Prepares text for the full-text index and its queries. Vowel marks and loose accents are left
 * out, and scripts written without spaces are split per character so any part of a sentence can be
 * found.
 */
export function toIndexText(text: string): string {
  if (ASCII_ONLY.test(text)) return text;
  return text
    .normalize("NFKC")
    .replace(ACCENTED_SCRIPT_CHARS, (letter) => letter.normalize("NFD"))
    .replace(OPTIONAL_MARKS, "")
    .normalize("NFC")
    .replace(INVISIBLE_CHARS, "")
    .replace(UNSPACED_SCRIPT_CHARS, " $& ");
}

function foldBeyondAscii(text: string): string {
  return text
    .normalize("NFKD")
    .replace(OPTIONAL_MARKS, "")
    .normalize("NFC")
    .replace(INVISIBLE_CHARS, "")
    .replace(UNSPACED_SCRIPT_CHARS, " $& ")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ");
}

/**
 * Reduces text to lowercase words without accents for direct comparisons. Scripts written without
 * spaces are split per character, as in the full-text index.
 */
export function foldText(text: string): string {
  return text
    .replace(BEYOND_ASCII_RUN, foldBeyondAscii)
    .toLowerCase()
    .replace(ASCII_SEPARATORS, " ")
    .trim();
}

/**
 * Lowercases text and drops accents while keeping punctuation and emoji, so any part of it can be
 * found as typed. Curly quotes count as straight ones.
 */
export function foldKeepingSymbols(text: string): string {
  return text
    .normalize("NFD")
    .replace(OPTIONAL_MARKS, "")
    .replace(INVISIBLE_CHARS, "")
    .replace(CURLY_SINGLE_QUOTES, "'")
    .replace(CURLY_DOUBLE_QUOTES, '"')
    .normalize("NFC")
    .toLowerCase();
}

/** Splits a query into words and quoted phrases, dropping terms without any letter or digit. */
export function parseSearchTerms(query: string): Array<SearchTerm> {
  return Array.from(query.normalize("NFKC").matchAll(/"([^"]+)"|([^\s"]+)/gu), (match) => ({
    text: match[1] ?? match[2] ?? "",
    isPhrase: match[1] !== undefined,
  })).filter((term) => WORD_CHAR.test(term.text));
}

/** Builds the FTS5 expression that requires every term, matching words by their beginning. */
export function buildFtsExpression(terms: ReadonlyArray<SearchTerm>): string {
  return terms
    .map((term) => {
      const phrase = toIndexText(term.text).trim();
      const matchesPrefix = !term.isPhrase && phrase.length >= MIN_PREFIX_LENGTH;
      return `"${phrase}"${matchesPrefix ? "*" : ""}`;
    })
    .join(" AND ");
}

/** Checks that every term starts a word somewhere in the text. Both must already be folded. */
export function matchesEveryTerm(foldedText: string, foldedTerms: ReadonlyArray<string>): boolean {
  const text = ` ${foldedText}`;
  return foldedTerms.every((term) => text.includes(` ${term}`));
}
