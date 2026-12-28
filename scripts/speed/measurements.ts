import type { SpeedMeasurements } from "./speedLimits.ts";
import type { CountedWork } from "./workCounter.ts";

/** The moment at which the clock of the speed check stands still. */
export const NOW_MS = Date.UTC(2026, 11, 15, 12);

function describeStretch({ longestStretch: { steps, heaviest } }: CountedWork) {
  return { value: steps, heaviest };
}

/** What storing one of `count` items took. */
export function describeStoring(name: string, work: CountedWork, count: number): SpeedMeasurements {
  const { heaviest } = work;
  const pagesPerItem = Math.round((work.indexPagesWritten / count) * 100) / 100;
  return {
    [`${name}: SQLite steps`]: { value: Math.round(work.steps / count), heaviest },
    [`${name}: rows written`]: { value: Math.round(work.rowsWritten / count) },
    [`${name}: search index pages written`]: { value: pagesPerItem },
    [`${name}, ${String(count)} in a row: SQLite steps without a pause`]: describeStretch(work),
  };
}

/** What a pass took in which nothing was new. */
export function describeQuietPass(name: string, work: CountedWork): SpeedMeasurements {
  const { heaviest } = work;
  return {
    [`${name}: SQLite steps`]: { value: work.steps, heaviest },
    [`${name}: rows written`]: { value: work.rowsWritten },
    [`${name}: SQLite steps without a pause`]: describeStretch(work),
  };
}
