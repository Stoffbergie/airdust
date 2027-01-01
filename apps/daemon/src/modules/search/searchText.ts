const INVISIBLE_CHARS = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu;
const UNSPACED_SCRIPT_CHARS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
const ASCII_ONLY = /^[\n\r\t -~]*$/;
const BEYOND_ASCII_RUN = /[\u0080-\uffff](?:[ \u0080-\uffff]*[\u0080-\uffff])?/g;
const ASCII_SEPARATORS = /[\0-/:-`{-\u007f]+/g;
const OPTIONAL_MARKS =
  /[\u0300-\u0344\u0346-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\ufe0e\ufe0f]/g;
const ACCENTED_SCRIPT_CHARS = /[\p{Script=Greek}\p{Script=Cyrillic}]/gu;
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
 * spaces are split per character, as in the full-text index. The kept mail index holds folded text,
 * so raise `WORD_INDEX_VERSION` in `mailWordIndex.ts` when the result changes.
 */
export function foldText(text: string): string {
  return text
    .replace(BEYOND_ASCII_RUN, foldBeyondAscii)
    .toLowerCase()
    .replace(ASCII_SEPARATORS, " ")
    .replace(/\s+/g, " ")
    .trim();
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

/** Whether a term starts a word in a text, or is there as whole words when it is a phrase. */
function hasTerm(foldedText: string, foldedTerm: string, isPhrase: boolean): boolean {
  if (isPhrase) return ` ${foldedText} `.includes(` ${foldedTerm} `);
  return foldedText.startsWith(foldedTerm) || foldedText.includes(` ${foldedTerm}`);
}

/** Checks that every search term matches folded text; quoted terms require whole words. */
export function matchesEverySearchTerm(
  foldedText: string,
  terms: ReadonlyArray<SearchTerm>,
): boolean {
  return matchesEverySearchTermInFields([foldedText], terms);
}

/** Matches unquoted terms anywhere in a folded filename and quoted terms as whole words. */
export function matchesFilenameTerms(
  foldedName: string,
  terms: ReadonlyArray<SearchTerm>,
): boolean {
  const padded = ` ${foldedName} `;
  return terms.every(({ text: raw, isPhrase }) => {
    const folded = foldText(raw);
    if (folded === "") return true;
    return isPhrase ? padded.includes(` ${folded} `) : foldedName.includes(folded);
  });
}

/** Checks that every search term matches within at least one field, without crossing fields. */
export function matchesEverySearchTermInFields(
  fields: ReadonlyArray<string>,
  terms: ReadonlyArray<SearchTerm>,
): boolean {
  if (terms.length === 0) return true;
  return terms.every(({ text: raw, isPhrase }) => {
    const folded = foldText(raw);
    if (folded === "") return true;
    return fields.some((field) => hasTerm(field, folded, isPhrase));
  });
}
