import { splitWebLinks } from "@airdust/shared/links/webLinks";

/** A space that shows wherever it is. */
export const HARD_SPACE = "\u00a0";

interface OutlineRun {
  readonly text: string;
  readonly look: string;
}

interface OutlineLine {
  readonly place: string;
  readonly part: number;
  readonly runs: Array<OutlineRun>;
  /** Shows also when nothing is on it. */
  isKept: boolean;
}

function mergeRuns(runs: ReadonlyArray<OutlineRun>): ReadonlyArray<OutlineRun> {
  const merged: Array<OutlineRun> = [];
  for (const { text, look } of runs) {
    const last = merged.at(-1);
    if (last?.look === look) merged[merged.length - 1] = { look, text: last.text + text };
    else merged.push({ look, text });
  }
  return merged.map(({ look, text }) => ({ look, text: text.replace(/[ \t\r\n]+/g, " ") }));
}

/** Leaves out the spaces that do not show: all at the end, and those HTML drops at the start. */
function trimRuns(runs: ReadonlyArray<OutlineRun>): ReadonlyArray<OutlineRun> {
  const start = runs.findIndex(({ text }) => text !== " ");
  const end = runs.findLastIndex(({ text }) => text.trim().length > 0) + 1;
  if (end === 0) return [];
  const filled = runs.slice(start, end);
  return filled.map(({ look, text }, index) => {
    const startTrimmed = index === 0 ? text.replace(/^ /, "") : text;
    const shown = index === filled.length - 1 ? startTrimmed.trimEnd() : startTrimmed;
    return { look, text: shown.replaceAll(HARD_SPACE, " ") };
  });
}

/** How a link looks, or nothing for an address that is a link by itself. */
export function describeLink(href: string, text: string): ReadonlyArray<string> {
  return splitWebLinks(text)[0]?.href === href ? [] : [`link ${href}`];
}

/**
 * Lists what a message says line by line, with how and where each part stands. Two messages with
 * the same outline say the same. Empty lines before and after it make no difference.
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
    this.lines.push({ place, part, runs: [], isKept: false });
  }

  /** Lets the current line show, also when it stays empty. */
  keepLine(): void {
    if (this.lines.length === 0) this.startLine();
    const line = this.lines.at(-1);
    if (line !== undefined) line.isKept = true;
  }

  addText(text: string, look: ReadonlyArray<string> = []): void {
    if (text.length === 0) return;
    if (this.lines.length === 0) this.startLine();
    if (text.includes(HARD_SPACE)) this.keepLine();
    this.lines.at(-1)?.runs.push({ text, look: [...new Set(look)].toSorted().join("\n") });
  }

  /** Ends an entry of a list. One without anything in it still has its bullet. */
  endEntry(place: string, part: number): void {
    const start = this.lines.findIndex((line) => line.part === part);
    if (this.lines.slice(start).some(({ runs }) => trimRuns(mergeRuns(runs)).length > 0)) return;
    this.lines.splice(start, Infinity, { place, part, runs: [], isKept: true });
    this.addText("•", ["empty"]);
  }

  toString(): string {
    const shown = this.lines
      .map((line) => ({ ...line, runs: trimRuns(mergeRuns(line.runs)) }))
      .filter(({ runs, isKept }) => isKept || runs.length > 0);
    const isFilled = ({ runs }: (typeof shown)[number]) => runs.length > 0;
    const lines = shown.slice(shown.findIndex(isFilled), shown.findLastIndex(isFilled) + 1);
    return JSON.stringify(
      lines.map(({ place, part, runs }, index) => [
        place,
        part === lines[index - 1]?.part,
        runs.map(({ look, text }) => [look, text]),
      ]),
    );
  }
}
