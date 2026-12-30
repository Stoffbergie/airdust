const PARTS = /-?"[^"]*"|\S+/g;
const UNWANTED = /^-(?:\p{L}|\d{4}|"[^"]*[\p{L}\d])/u;
const END_OF_SENTENCE = /[?!.,;:]+$/;
const REFERENCE = /^(\p{L}{2,})(-?)(\d{2,})$/u;
const GROUPED_NUMBER = /^R?\d{1,3}(?:[,.]\d{3})+$/i;
const LONG_NUMBER = /^R?\d{4,9}$/i;
const AMOUNT = /^R?(\d+)$/i;
const YEAR = /^(?:19|20)\d\d$/;
const THOUSANDS = /\B(?=(?:\d{3})+$)/g;

/** What a search asks for: any of these, but nothing with an unwanted word. */
interface Alternatives {
  readonly alternatives: readonly [string, ...Array<string>];
  readonly unwanted: ReadonlyArray<string>;
}

function listParts(query: string): ReadonlyArray<string> {
  return query.match(PARTS) ?? [];
}

/** Has a word found as a whole only, in each spelling, and not as the beginning of others. */
function writeWhole(word: string): ReadonlyArray<string> {
  return [word, ...spellOtherwise(word)].map((one) => (one.startsWith('"') ? one : `"${one}"`));
}

/** Takes a search with `OR` and `-word` apart. */
export function readAlternatives(query: string): Alternatives {
  const parts = listParts(query);
  const unwanted = parts.filter((part) => UNWANTED.test(part));
  if (unwanted.length === 0 && !parts.includes("OR")) return { alternatives: [query], unwanted };
  const found: Array<Array<string>> = [[]];
  for (const part of parts) {
    if (part === "OR") found.push([]);
    else if (!unwanted.includes(part)) found.at(-1)?.push(part);
  }
  const [first = "", ...others] = found.map((one) => one.join(" ")).filter((one) => one !== "");
  return {
    alternatives: [first, ...others],
    unwanted: unwanted.flatMap((part) => writeWhole(part.slice(1))),
  };
}

/** Whether a search uses `OR` or `-word`, so that it is not a name. */
export function usesAlternatives(query: string): boolean {
  return listParts(query).some((part) => part === "OR" || UNWANTED.test(part));
}

/** Lists the other ways to write an amount, in rand as well. */
function spellAmount(word: string): ReadonlyArray<string> {
  const [, digits = ""] = AMOUNT.exec(word.replaceAll(/[,.]/g, "")) ?? [];
  const grouped = digits.replaceAll(THOUSANDS, " ");
  return [digits, `"${grouped}"`, `R${digits}`, `"R${grouped}"`];
}

/** Lists how else a reference or amount can be written, with what the index takes as two words. */
function spellOtherwise(part: string): ReadonlyArray<string> {
  const word = part.replace(END_OF_SENTENCE, "");
  const [, letters, dash, digits] = REFERENCE.exec(word) ?? [];
  if (letters !== undefined)
    return [dash === "" ? `"${letters} ${digits}"` : `${letters}${digits}`];
  const isAmount = GROUPED_NUMBER.test(word) || (LONG_NUMBER.test(word) && !YEAR.test(word));
  return isAmount ? spellAmount(word) : [];
}

/** Writes `ipt3790` as `IPT-3790` is indexed, `100000` as `R100,000` is, and the other way around. */
export function listOtherSpellings(query: string): ReadonlyArray<string> {
  const parts = listParts(query).map((part) => ({ part, others: spellOtherwise(part) }));
  const mostSpellings = Math.max(0, ...parts.map(({ others }) => others.length));
  return Array.from({ length: mostSpellings }, (_, index) =>
    parts.map(({ part, others }) => others[index] ?? others[0] ?? part).join(" "),
  );
}
