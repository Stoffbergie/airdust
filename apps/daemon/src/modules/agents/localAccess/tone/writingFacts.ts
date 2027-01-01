import { oneLine } from "../look/plainLines.ts";

const MOST_EXAMPLES = 5;
const EXAMPLE_START = 220;
const EXAMPLE_END = 70;
/** From this share of the texts on, something is what the person usually does. */
const USUALLY = 0.4;

const GREETING =
  /^(?:hi|hey|hello|hallo|hoi|haai|dag|dear|beste|liewe|lieve|yo|good (?:morning|afternoon|evening)|morning|goeie ?m[oô]re|goedemorgen|m[oô]re)(?: (?:there|all|team|almal|allemaal))?(?=[\s,!.:]|$)/iu;
const CLOSING =
  /(?:^|[\n.!?,]\s*)((?:many thanks|thanks|thank you|thx|cheers|(?:kind |warm |best )?regards|all the best|best|sincerely|groete|vriendelike groete|(?:met )?vriendelijke groeten?|groetjes|groeten|dankie|bedankt)[,.!]*(?:\s+\p{Lu}[\p{L}.]*){0,2})\s*$/iu;
const EMOJI = /\p{Extended_Pictographic}/u;
const FULL_STOP = /[.]$/;

const LANGUAGES = {
  English: "the is are you i to and we for it that can will have this on with be do",
  Afrikaans: "nie jy ek vir ons dit baie kan sal wat het die en is jou my ook gaan as",
  Dutch: "niet ik je het een voor van dat maar wij jij de en is kan heb ook zijn nog",
} as const;

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Names what most texts have in common, such as `Hey`, or nothing when they have nothing. */
function findUsual(found: ReadonlyArray<string | undefined>): string | undefined {
  const counts = new Map<string, { readonly words: string; readonly count: number }>();
  for (const words of found) {
    if (words === undefined) continue;
    const key = words.toLowerCase().replaceAll(/[^\p{L}]/gu, "");
    counts.set(key, { words, count: (counts.get(key)?.count ?? 0) + 1 });
  }
  const all = [...counts.values()].toSorted((a, b) => b.count - a.count);
  const total = all.reduce((sum, { count }) => sum + count, 0);
  return total >= found.length * USUALLY ? all[0]?.words : undefined;
}

/** Names the languages most texts are in, when they have enough words to tell. */
function describeLanguage(texts: ReadonlyArray<string>): string {
  const words = texts
    .join(" ")
    .toLowerCase()
    .split(/[^\p{L}]+/u);
  const scores = Object.entries(LANGUAGES)
    .map(([name, common]) => {
      const known = new Set(common.split(" "));
      return { name, score: words.filter((word) => known.has(word)).length };
    })
    .toSorted((a, b) => b.score - a.score);
  const [first, second] = scores;
  if (first === undefined || second === undefined || first.score < 2) return "";
  return first.score >= 1.5 * second.score ? `in ${first.name}` : "";
}

function describeLength(texts: ReadonlyArray<string>): string {
  const lengths = texts.map(countWords).toSorted((a, b) => a - b);
  const usual = lengths[Math.floor(lengths.length / 2)] ?? 0;
  return `usually ${String(usual)} ${usual === 1 ? "word" : "words"}`;
}

function describeCapitals(texts: ReadonlyArray<string>): string {
  const starts = texts.flatMap((text) => /\p{L}/u.exec(text)?.[0] ?? []);
  if (starts.length === 0) return "";
  const small = starts.filter((letter) => letter === letter.toLowerCase()).length;
  return small >= starts.length / 2 ? "starts with a small letter" : "starts with a capital";
}

function describeStops(texts: ReadonlyArray<string>): string {
  const withStop = texts.filter((text) => FULL_STOP.test(text)).length;
  return withStop >= texts.length / 2 ? "full stop at the end" : "no full stop at the end";
}

/** Counts how somebody writes: how long, with which greeting and closing, and so on. */
export function describeWriting(texts: ReadonlyArray<string>): string {
  const greeting = findUsual(texts.map((text) => GREETING.exec(text)?.[0]));
  const closing = findUsual(texts.map((text) => CLOSING.exec(text)?.[1]));
  const withEmoji = texts.filter((text) => EMOJI.test(text)).length;
  const parts = [
    describeLength(texts),
    greeting === undefined ? "no greeting" : `greets with "${oneLine(greeting)}"`,
    closing === undefined ? "no closing" : `closes with "${oneLine(closing)}"`,
    describeCapitals(texts),
    describeStops(texts),
    withEmoji === 0 ? "no emoji" : `emoji in ${String(withEmoji)} of ${String(texts.length)}`,
    describeLanguage(texts),
  ];
  return parts.filter((part) => part !== "").join(", ");
}

/** Picks a few of the newest texts that differ, as five times the same shows little. */
export function pickExamples(texts: ReadonlyArray<string>): ReadonlyArray<string> {
  const starts = new Set<string>();
  const differing = texts.filter((text) => {
    const words = text.toLowerCase().split(/\s+/);
    const start = words.slice(2, 5).join(" ") || "short";
    if (starts.has(start)) return false;
    starts.add(start);
    return true;
  });
  return differing.slice(0, MOST_EXAMPLES);
}

/** Quotes a text in one line, and of a long one how it starts and ends. */
export function quoteExample(text: string): string {
  const line = text
    .trim()
    .replaceAll(/\s*\n+\s*/g, " / ")
    .replaceAll(/[^\S\n]+/g, " ")
    .replaceAll('"', "'");
  const isLong = line.length > EXAMPLE_START + EXAMPLE_END + 10;
  const shown = isLong
    ? `${line.slice(0, EXAMPLE_START).trimEnd()} [...] ${line.slice(-EXAMPLE_END).trimStart()}`
    : line;
  return `  "${shown}"`;
}
