const MOST_EXAMPLES = 3;
const EXAMPLE_START = 80;
const EXAMPLE_END = 30;

/** Picks a few of the newest texts that differ, as three times the same shows little. */
export function pickExamples(texts: ReadonlyArray<string>): ReadonlyArray<string> {
  const starts = new Set<string>();
  const differing = texts.filter((text) => {
    const words = text.trim().toLowerCase().split(/\s+/);
    const start = words.slice(2, 5).join(" ") || words.join(" ");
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
  const characters = Array.from(line);
  const isLong = characters.length > EXAMPLE_START + EXAMPLE_END + 10;
  const start = characters.slice(0, EXAMPLE_START).join("").trimEnd();
  const end = characters.slice(-EXAMPLE_END).join("").trimStart();
  return `"${isLong ? `${start} [...] ${end}` : line}"`;
}
