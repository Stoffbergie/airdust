import { splitWebLinks } from "@airdust/shared/webLinks";

interface OutlineRun {
  readonly text: string;
  readonly look: string;
}

interface OutlineLine {
  readonly place: string;
  readonly part: number;
  readonly runs: Array<OutlineRun>;
}

function mergeRuns(runs: ReadonlyArray<OutlineRun>): ReadonlyArray<OutlineRun> {
  const merged: Array<OutlineRun> = [];
  for (const { text, look } of runs) {
    const last = merged.at(-1);
    if (last?.look === look) merged[merged.length - 1] = { look, text: last.text + text };
    else merged.push({ look, text });
  }
  return merged.map(({ look, text }) => ({ look, text: text.replace(/\s+/g, " ") }));
}

function trimRuns(runs: ReadonlyArray<OutlineRun>): ReadonlyArray<OutlineRun> {
  const isFilled = ({ text }: OutlineRun) => text.trim().length > 0;
  const start = runs.findIndex(isFilled);
  if (start === -1) return [];
  const filled = runs.slice(start, runs.findLastIndex(isFilled) + 1);
  return filled.map(({ look, text }, index) => {
    const startTrimmed = index === 0 ? text.trimStart() : text;
    return { look, text: index === filled.length - 1 ? startTrimmed.trimEnd() : startTrimmed };
  });
}

/** How a link looks, or nothing for an address that is a link by itself. */
export function describeLink(href: string, text: string): ReadonlyArray<string> {
  return splitWebLinks(text)[0]?.href === href ? [] : [`link ${href}`];
}

/**
 * Lists what a message says line by line, with how and where each part stands. Two messages with
 * the same outline say the same. Empty lines, and how many spaces there are, make no difference.
 */
export class ChatOutline {
  private readonly lines: Array<OutlineLine> = [];
  private partCount = 0;

  /** Starts an entry of a list or a quote, and returns its number. */
  startPart(): number {
    this.partCount += 1;
    return this.partCount;
  }

  startLine(place = "", part = 0): void {
    this.lines.push({ place, part, runs: [] });
  }

  addText(text: string, look: ReadonlyArray<string> = []): void {
    if (text.length === 0) return;
    if (this.lines.length === 0) this.startLine();
    this.lines.at(-1)?.runs.push({ text, look: [...new Set(look)].toSorted().join("\n") });
  }

  toString(): string {
    const filled = this.lines
      .map((line) => ({ ...line, runs: trimRuns(mergeRuns(line.runs)) }))
      .filter(({ runs }) => runs.length > 0);
    return JSON.stringify(
      filled.map(({ place, part, runs }, index) => [
        place,
        part === filled[index - 1]?.part,
        runs.map(({ look, text }) => [look, text]),
      ]),
    );
  }
}
