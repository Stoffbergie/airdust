// @effect-diagnostics globalDate:off extendsNativeError:off
import type { Page } from "../store/scopedPages.ts";

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

/** The arguments of a call, as the assistant gave them. */
export type CallArguments = Readonly<Record<string, unknown>>;

/** Says what is wrong with an argument, in words the assistant can act on. */
export class ArgumentError extends Error {}

export function readExactText(params: CallArguments, key: string): string {
  const value = params[key];
  return typeof value === "string" ? value : "";
}

export function readText(params: CallArguments, key: string): string {
  return readExactText(params, key).trim();
}

function readLimit(params: CallArguments): number {
  const value = params["limit"];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_LIST_LIMIT;
  }
  return Math.min(MAX_LIST_LIMIT, Math.max(1, Math.trunc(value)));
}

function isCalendarDay(day: string): boolean {
  const timestampMs = Date.parse(day);
  return !Number.isNaN(timestampMs) && new Date(timestampMs).toISOString().startsWith(day);
}

function readOffset(params: CallArguments): number {
  const value = params["offset"];
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/** Reads which part of a list to give. */
export function readPage(params: CallArguments): Page {
  return { offset: readOffset(params), limit: readLimit(params) };
}

/** Reads an optional date in local time. */
export function readDate(params: CallArguments, key: string): number | undefined {
  const text = String(params[key] ?? "").trim();
  if (text.length === 0) return undefined;
  const [, day, time = "T00:00"] = /^(\d{4}-\d{2}-\d{2})(T.+)?$/.exec(text) ?? [];
  const date = day !== undefined && isCalendarDay(day) ? Date.parse(day + time) : Number.NaN;
  if (Number.isNaN(date)) {
    throw new ArgumentError(`${key} has to be a date like 2026-12-08 or 2026-12-08T14:00`);
  }
  return date;
}

/** Reads an optional argument that has to be one of a few words. */
export function readChoice<Choice extends string>(
  params: CallArguments,
  key: string,
  choices: ReadonlyArray<Choice>,
): Choice | undefined {
  const value = params[key] ?? undefined;
  if (value === undefined) return undefined;
  const choice = choices.find((one) => one === value);
  if (choice === undefined)
    throw new ArgumentError(`${key} has to be one of ${choices.join(", ")}`);
  return choice;
}
