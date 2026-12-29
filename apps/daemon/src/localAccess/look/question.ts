import { SEARCH_KINDS } from "../../store/scopedSearch.ts";
import type { TimeRange } from "../../store/searchTimeWords.ts";
import { ArgumentError } from "../callArguments.ts";
import { readTimes, takeTime } from "./questionTime.ts";

const PARTS = /([a-z]+):("[^"]*"|\S*)|"[^"]*"|\S+/gi;
const OPERATORS = ["from", "type", "account", "on", "after", "before", "skip"] as const;
const LATEST = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };

type Operator = (typeof OPERATORS)[number];

/** What `look` was asked, taken apart. */
export interface Question {
  /** The words to find, without what limits them. */
  readonly words: string;
  /** The words with the time that was among them. */
  readonly allWords: string;
  readonly from: string | undefined;
  readonly kind: (typeof SEARCH_KINDS)[number] | undefined;
  readonly account: string | undefined;
  /** The time asked for. A weekday can be the last or the next one. */
  readonly times: ReadonlyArray<TimeRange>;
  /** How many results were given before. */
  readonly skip: number;
}

function isOperator(name: string): name is Operator {
  return OPERATORS.some((operator) => operator === name);
}

function readTime(operator: Operator, text: string, nowMs: number): ReadonlyArray<TimeRange> {
  const times = readTimes(text, nowMs);
  if (times.length > 0) return times;
  throw new ArgumentError(
    `${operator}: does not know "${text}". Use today, mon, "last week", 2h, 2026-12-20 or 12-20..12-24`,
  );
}

function readKind(text: string | undefined): Question["kind"] {
  const kind = SEARCH_KINDS.find((one) => one === text?.replace(/s$/, ""));
  if (kind !== undefined || text === undefined) return kind;
  throw new ArgumentError(`type: has to be one of ${SEARCH_KINDS.join(", ")}`);
}

/** Adds a limit. One without a letter or number would find more than was asked for. */
function addLimit(given: Map<Operator, string>, name: Operator, value: string): void {
  const text = value.replaceAll('"', "").trim();
  if (!/[\p{L}\p{N}]/u.test(text))
    throw new ArgumentError(`${name}: needs a word or number right behind it`);
  given.set(name, text);
}

/** Gives a question as it was, but with other results left out at the start. */
export function skipTo(text: string, skip: number): string {
  const parts = [...text.matchAll(PARTS)].filter(([, name]) => name?.toLowerCase() !== "skip");
  return [...parts.map(([part]) => part), `skip:${String(skip)}`].join(" ");
}

/** Joins the limits of a time into one, or says that there is no such time. */
function readLimits(given: ReadonlyMap<Operator, string>, nowMs: number): ReadonlyArray<TimeRange> {
  const [on, after, before] = [given.get("on"), given.get("after"), given.get("before")];
  const hasEnds = after !== undefined || before !== undefined;
  if (on !== undefined) {
    if (hasEnds) throw new ArgumentError("on: does not go with after: or before:");
    return readTime("on", on, nowMs);
  }
  if (!hasEnds) return [];
  const [start = LATEST] = after === undefined ? [] : readTime("after", after, nowMs);
  const [end] = before === undefined ? [] : readTime("before", before, nowMs);
  const range = { fromMs: start.fromMs, toMs: end?.fromMs ?? LATEST.toMs };
  if (range.toMs > range.fromMs) return [range];
  throw new ArgumentError("before: has to be a later time than after:");
}

/** Takes a question apart into words and limits, such as `invoice from:ann type:mail after:mon`. */
export function readQuestion(text: string, nowMs: number): Question {
  const given = new Map<Operator, string>();
  const words: Array<string> = [];
  for (const [part, name = "", value = ""] of text.matchAll(PARTS)) {
    const operator = name.toLowerCase();
    if (isOperator(operator)) addLimit(given, operator, value);
    else words.push(part);
  }
  const skip = Number(given.get("skip") ?? 0);
  if (!Number.isSafeInteger(skip) || skip < 0) throw new ArgumentError("skip: has to be a number");
  const limits = readLimits(given, nowMs);
  const found = limits.length > 0 ? { words, times: limits } : takeTime(words, nowMs);
  return {
    words: found.words.join(" "),
    allWords: words.join(" "),
    from: given.get("from"),
    kind: readKind(given.get("type")),
    account: given.get("account"),
    times: found.times,
    skip,
  };
}
