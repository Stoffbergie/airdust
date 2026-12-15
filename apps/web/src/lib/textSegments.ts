export interface TextSegment {
  readonly text: string;
  readonly matched: boolean;
  readonly start: number;
}

function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Splits text into runs that match one of the given phrases and the runs between them, each with
 * its offset.
 */
export function segmentByPhrases(
  text: string,
  phrases: ReadonlyArray<string>,
  options: { readonly ignoreCase: boolean },
): Array<TextSegment> {
  const wanted = phrases.filter((phrase) => phrase.length > 0);
  if (wanted.length === 0) return [{ text, matched: false, start: 0 }];
  const pattern = new RegExp(
    wanted.map(escapeForPattern).join("|"),
    options.ignoreCase ? "gi" : "g",
  );
  const segments: Array<TextSegment> = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    if (match[0].length === 0) continue;
    if (match.index > cursor) {
      segments.push({ text: text.slice(cursor, match.index), matched: false, start: cursor });
    }
    segments.push({ text: match[0], matched: true, start: match.index });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false, start: cursor });
  }
  return segments;
}
