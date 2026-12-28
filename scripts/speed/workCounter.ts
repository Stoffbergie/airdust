// @effect-diagnostics nodeBuiltinImport:off
import { type DatabaseSync, StatementSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

const HEAVIEST_SHOWN = 3;

interface StatementWork {
  steps: number;
  runs: number;
}

/** What SQLite did for a piece of work. The same work always gives the same numbers. */
export interface CountedWork {
  readonly steps: number;
  /** Every row that was stored, changed or removed, also by triggers and in the search index. */
  readonly rowsWritten: number;
  /** How many pages the search index wrote out. It holds words back to write them together. */
  readonly indexPagesWritten: number;
  /** The statements that took the most steps, to show where a rise comes from. */
  readonly heaviest: ReadonlyArray<string>;
  /** The most steps in a row in which nothing else, such as a click, got its turn. */
  readonly longestStretch: Pick<CountedWork, "steps" | "heaviest">;
}

const workBySql = new Map<string, StatementWork>();
/** The statements since others last got their turn, and those of the longest such stretch. */
let currentStretch = new Map<string, StatementWork>();
let longestStretch = currentStretch;

function addTo(workOf: Map<string, StatementWork>, sql: string, steps: number): void {
  const work = workOf.get(sql) ?? { steps: 0, runs: 0 };
  work.steps += steps;
  work.runs += 1;
  workOf.set(sql, work);
}

function sumSteps(workOf: ReadonlyMap<string, StatementWork>): number {
  return [...workOf.values()].reduce((sum, { steps }) => sum + steps, 0);
}

/** Goes on with the stretch until others get their turn, which ends it. */
function addToStretch(sql: string, steps: number): void {
  if (currentStretch.size === 0) {
    setImmediate(() => {
      if (sumSteps(currentStretch) > sumSteps(longestStretch)) longestStretch = currentStretch;
      currentStretch = new Map();
    });
  }
  addTo(currentStretch, sql, steps);
}

function readSteps(statement: StatementSync): number {
  return (statement as StatementSync & { stat: (counter: "vmStep") => number }).stat("vmStep");
}

function addWork(statement: StatementSync, stepsBefore: number): void {
  const steps = readSteps(statement) - stepsBefore;
  addTo(workBySql, statement.sourceSQL, steps);
  addToStretch(statement.sourceSQL, steps);
}

/** Has every statement of this process counted from now on. */
export function startCounting(): void {
  for (const method of ["run", "get", "all"] as const) {
    const execute = StatementSync.prototype[method] as (...args: Array<unknown>) => unknown;
    const counted = function (this: StatementSync, ...args: Array<unknown>): unknown {
      const stepsBefore = readSteps(this);
      try {
        return execute.apply(this, args);
      } finally {
        addWork(this, stepsBefore);
      }
    };
    Object.defineProperty(StatementSync.prototype, method, { value: counted });
  }
  const iterate = StatementSync.prototype.iterate as (...args: Array<unknown>) => Iterable<unknown>;
  const countedIterate = function* (this: StatementSync, ...args: Array<unknown>) {
    const stepsBefore = readSteps(this);
    try {
      yield* iterate.apply(this, args);
    } finally {
      addWork(this, stepsBefore);
    }
  };
  Object.defineProperty(StatementSync.prototype, "iterate", { value: countedIterate });
}

function countRowsWritten(db: DatabaseSync): number {
  return Number(db.prepare(`SELECT total_changes() AS count`).get()?.["count"]);
}

const INDEX_STATE_ID = 10;
const INDEX_STATE_HEADER_BYTES = 8;

/** Reads a number of SQLite's variable length, and where the next one starts. */
function readVarint(bytes: Uint8Array, start: number): readonly [value: number, next: number] {
  let value = 0;
  let position = start;
  let byte = 0;
  do {
    byte = bytes[position] ?? 0;
    value = value * 128 + (byte & 127);
    position += 1;
  } while (byte > 127);
  return [value, position];
}

/** The search index keeps count of the pages it ever wrote, after its levels and segments. */
function countIndexPagesWritten(db: DatabaseSync): number {
  const tables = db
    .prepare(`SELECT name FROM pragma_table_list WHERE name GLOB 'fts_*_data'`)
    .all();
  return tables.reduce((sum, { name }) => {
    const state = db
      .prepare(`SELECT block FROM ${String(name)} WHERE id = ${String(INDEX_STATE_ID)}`)
      .get()?.["block"];
    if (!(state instanceof Uint8Array)) return sum;
    const [, segmentsAt] = readVarint(state, INDEX_STATE_HEADER_BYTES);
    const [, pagesAt] = readVarint(state, segmentsAt);
    return sum + readVarint(state, pagesAt)[0];
  }, 0);
}

function describeStatement([sql, { steps, runs }]: [string, StatementWork]): string {
  const text = sql.replaceAll(/\s+/g, " ").trim().slice(0, 160);
  return `${steps.toLocaleString("en")} steps in ${runs.toLocaleString("en")} runs: ${text}`;
}

function listHeaviest(workOf: ReadonlyMap<string, StatementWork>): ReadonlyArray<string> {
  const statements = [...workOf].sort(([, a], [, b]) => b.steps - a.steps);
  return statements.slice(0, HEAVIEST_SHOWN).map(describeStatement);
}

/** Counts what SQLite does while `work` runs. */
export async function countWork(db: DatabaseSync, work: () => unknown): Promise<CountedWork> {
  const rowsBefore = countRowsWritten(db);
  const pagesBefore = countIndexPagesWritten(db);
  workBySql.clear();
  await NodeTimersPromises.setImmediate();
  longestStretch = new Map();
  await work();
  await NodeTimersPromises.setImmediate();
  const steps = sumSteps(workBySql);
  const heaviest = listHeaviest(workBySql);
  return {
    steps,
    heaviest,
    rowsWritten: countRowsWritten(db) - rowsBefore,
    indexPagesWritten: countIndexPagesWritten(db) - pagesBefore,
    longestStretch: { steps: sumSteps(longestStretch), heaviest: listHeaviest(longestStretch) },
  };
}
