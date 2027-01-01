// @effect-diagnostics globalDate:off
import type { TraceStep, TraceStepKind } from "@airdust/contracts";
import { describeFailure } from "@airdust/shared/feedback/traceFailure";

const KEPT_MS = 5 * 60_000;
const MAX_HELD_MS = 30 * 60_000;
const MAX_KEPT_STEPS = 2000;
/** What repeats is one step for a minute at most, so that its time stays true. */
const MAX_REPEAT_MS = 60_000;
const MAX_KEPT_ITEMS = 12;
const SOURCES = new Set(["mail", "teams", "calendar", "notes", "reminders", "slack", "whatsapp"]);

/** Something a step was asked with. An item keeps its id here, and gets a code in a report. */
type KeptValue = { readonly itemId: string } | { readonly text: string };

/** A step as it is kept in memory. Nothing of it is ever written to disk. */
export interface KeptStep extends Omit<TraceStep, "with"> {
  readonly with: ReadonlyArray<readonly [string, KeptValue]>;
  readonly lastAt: number;
}

interface NewStep {
  readonly kind: TraceStepKind;
  /** A name from the code of Airdust, never something that was read or written. */
  readonly name: string;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  readonly startedAt?: number | undefined;
  readonly error?: unknown;
}

let keptSteps: Array<KeptStep> = [];
let heldFromMs = Number.POSITIVE_INFINITY;
let heldUntilMs = 0;

function describeValue(key: string, value: unknown): KeptValue | undefined {
  if (typeof value === "boolean") return { text: String(value) };
  if (Array.isArray(value)) return { text: `${String(value.length)} entries` };
  if (typeof value !== "string") return undefined;
  if (key === "source" && SOURCES.has(value)) return { text: value };
  const isItem = key === "id" || key.endsWith("Id");
  return isItem && value !== "" ? { itemId: value } : { text: `${String(value.length)} letters` };
}

function describeParams(params: Readonly<Record<string, unknown>>): KeptStep["with"] {
  return Object.entries(params)
    .filter(([key]) => /^[a-z][A-Za-z]{0,30}$/.test(key))
    .slice(0, MAX_KEPT_ITEMS)
    .flatMap(([key, value]) => {
      const kept = describeValue(key, value);
      return kept === undefined ? [] : [[key, kept] as const];
    });
}

function isSameStep(earlier: KeptStep, step: KeptStep): boolean {
  return (
    step.at - earlier.at <= MAX_REPEAT_MS &&
    earlier.kind === step.kind &&
    earlier.name === step.name &&
    earlier.failed === step.failed &&
    JSON.stringify(earlier.with) === JSON.stringify(step.with)
  );
}

/** The moment from which steps are kept: five minutes ago, or five minutes before a report began. */
function keepFromMs(nowMs: number): number {
  const usual = nowMs - KEPT_MS;
  return nowMs < heldUntilMs ? Math.min(usual, heldFromMs) : usual;
}

/** Keeps what led up to a report while someone writes it, for half an hour at most. */
export function holdSteps(): void {
  const nowMs = Date.now();
  if (nowMs < heldUntilMs) return;
  heldFromMs = nowMs - KEPT_MS;
  heldUntilMs = nowMs + MAX_HELD_MS;
}

export function releaseSteps(): void {
  heldUntilMs = 0;
}

function forgetOldSteps(nowMs: number): void {
  const firstKept = keptSteps.findIndex((step) => step.lastAt >= keepFromMs(nowMs));
  const overflow = keptSteps.length - MAX_KEPT_STEPS;
  const forgotten = firstKept === -1 ? keptSteps.length : Math.max(firstKept, overflow);
  if (forgotten > 0) keptSteps = keptSteps.slice(forgotten);
}

/** Some more is let in first, so that the list is not cut at every step. */
function hasTooMuch(nowMs: number): boolean {
  const oldest = keptSteps[0];
  if (oldest === undefined) return false;
  return (
    keptSteps.length > MAX_KEPT_STEPS * 1.2 || oldest.lastAt < keepFromMs(nowMs) - KEPT_MS * 0.2
  );
}

/** Remembers for five minutes, in memory only, that Airdust did something. */
export function recordStep(step: NewStep): void {
  const nowMs = Date.now();
  const kept: KeptStep = {
    at: step.startedAt ?? nowMs,
    lastAt: nowMs,
    kind: step.kind,
    name: step.name,
    with: describeParams(step.params ?? {}),
    ...(step.startedAt === undefined ? {} : { ms: nowMs - step.startedAt }),
    ...(step.error === undefined ? {} : describeFailure(step.error)),
  };
  const previous = keptSteps.at(-1);
  if (previous !== undefined && isSameStep(previous, kept)) {
    keptSteps[keptSteps.length - 1] = {
      ...previous,
      lastAt: nowMs,
      ms: Math.max(previous.ms ?? 0, kept.ms ?? 0),
      times: (previous.times ?? 1) + 1,
    };
    return;
  }
  keptSteps.push(kept);
  if (hasTooMuch(nowMs)) forgetOldSteps(nowMs);
}

/** Runs something and remembers how long it took and whether it worked. */
export async function recordRun<TResult>(
  step: Pick<NewStep, "kind" | "name" | "params">,
  run: () => Promise<TResult>,
): Promise<TResult> {
  const startedAt = Date.now();
  try {
    const result = await run();
    recordStep({ ...step, startedAt });
    return result;
  } catch (error) {
    recordStep({ ...step, startedAt, error });
    throw error;
  }
}

/** The steps of the last five minutes, the oldest first. */
export function listKeptSteps(): ReadonlyArray<KeptStep> {
  forgetOldSteps(Date.now());
  return keptSteps.toSorted((a, b) => a.at - b.at);
}
