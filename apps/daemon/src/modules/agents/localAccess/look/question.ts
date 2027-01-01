import { readAlternatives, usesAlternatives } from "../../../search/searchAlternatives.ts";
import { isMe } from "../../../search/searchNarrowing.ts";
import type { TimeRange } from "../../../search/searchTimeWords.ts";
import { SEARCH_KINDS } from "../../scoped/scopedSearch.ts";
import { findTopic, isQuestion } from "../../scoped/scopedSearchWords.ts";
import { type EntryState, STATES } from "../../scoped/scopedStates.ts";
import { ArgumentError } from "../callArguments.ts";
import { readLength } from "./freeTime.ts";
import { readTimes, takeTime, type TimeClock } from "./questionTime.ts";

const PARTS = /([a-z]+):("[^"]*"|\S*)|"[^"]*"|\S+/gi;
const OPERATORS = [
  "from",
  "to",
  "with",
  "type",
  "account",
  "in",
  "has",
  "on",
  "after",
  "before",
  "is",
  "mentions",
  "free",
  "skip",
] as const;
const NOT_HERE = new Set(
  "cc bcc subject label folder size filename since until date sender kind by priority status tag category importance".split(
    " ",
  ),
);
const WITHOUT_LIMIT = new RegExp(`^-(?:${OPERATORS.join("|")}):`, "i");
const NOT_WITH_STATE = ["with", "in", "has"] as const;
const ASKED_STATES = STATES.filter((state) => state !== "mentioned");
const FILE_TYPE = /^(?:pdf|docx?|xlsx?|pptx?|csv|txt|png|jpe?g|gif|heic|webp|zip|ics|md)$/;
const LATEST = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };

type Operator = (typeof OPERATORS)[number];

/** What `look` was asked, taken apart. */
export interface Question {
  /** The words to find, without what limits them. */
  readonly words: string;
  /** The words with the time that was among them. */
  readonly allWords: string;
  /** Whether `OR` or `-word` is among the words, so that they are no name. */
  readonly hasAlternatives: boolean;
  readonly from: string | undefined;
  /** Whom it has to be from, to or with. */
  readonly person: string | undefined;
  readonly kind: (typeof SEARCH_KINDS)[number] | undefined;
  readonly account: string | undefined;
  /** The name of the chat it has to be in. */
  readonly chat: string | undefined;
  readonly hasLink: boolean;
  /** Whether it is a mail that has to have a file. */
  readonly hasFile?: boolean | undefined;
  /** What type of file it has to be, such as pdf. */
  readonly fileType?: string | undefined;
  /** What state it has to be in, such as unread. */
  readonly state: EntryState | undefined;
  /** For how many minutes the person has to be free. */
  readonly freeFor: number | undefined;
  /** The time asked for. A weekday can be the last or the next one. */
  readonly times: ReadonlyArray<TimeRange>;
  /** How many results were given before. */
  readonly skip: number;
}

function isOperator(name: string): name is Operator {
  return OPERATORS.some((operator) => operator === name);
}

/** Whether a question names nothing to look for and limits nothing, such as `what needs me now`. */
export function asksForNews(text: string): boolean {
  const isLimited = [...text.matchAll(PARTS)].some(
    ([, name = "", value = ""]) => name !== "" && (value !== "" || isOperator(name.toLowerCase())),
  );
  const isWhole = !isLimited && !usesAlternatives(text);
  return isWhole && isQuestion(text) && findTopic(text) === "";
}

function readTime(operator: Operator, text: string, clock: TimeClock): ReadonlyArray<TimeRange> {
  const times = readTimes(text, clock);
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

/** Reads who wrote it and with whom it is. What is to someone is what the person wrote to them. */
function readPeople(given: ReadonlyMap<Operator, string>): Pick<Question, "from" | "person"> {
  const [from, to, person] = [given.get("from"), given.get("to"), given.get("with")];
  if (isMe(person ?? "")) throw new ArgumentError("Leave out with:me, or use from:me");
  if (to === undefined) return { from, person };
  if (person !== undefined || !isMe(from ?? "me"))
    throw new ArgumentError("to: does not go with with:, or with from: another person");
  if (isMe(to)) throw new ArgumentError("to: is for what you wrote to someone. Leave out to:me");
  return { from: "me", person: to };
}

/** Reads what something has to have: a link, a file, or a type of file. */
function readHas(given: ReadonlyMap<Operator, string>): Pick<Question, "hasLink" | "fileType"> & {
  readonly isFile: boolean;
} {
  const has = given.get("has")?.toLowerCase() ?? "";
  const one = has.replace(/s$/, "");
  if (has === "" || one === "link") return { isFile: false, hasLink: one === "link" };
  if (one === "file") return { isFile: true, hasLink: false };
  const fileType = [has, one].find((type) => FILE_TYPE.test(type));
  if (fileType !== undefined) return { isFile: true, hasLink: false, fileType };
  throw new ArgumentError("has: has to be file, link, or a type of file such as pdf");
}

/** Reads the kind of thing to find. In a chat there are only messages and files. */
function pickKind(given: ReadonlyMap<Operator, string>): Question["kind"] {
  const type = readKind(given.get("type"));
  const kind = readHas(given).isFile ? "file" : type;
  if (type !== undefined && kind !== type)
    throw new ArgumentError("has: of a file needs type:file");
  if (!given.has("in")) return kind;
  if (kind === undefined || kind === "chat" || kind === "file") return kind ?? "chat";
  throw new ArgumentError("in: only goes with type:chat or type:file");
}

function readState(given: ReadonlyMap<Operator, string>): EntryState | undefined {
  const [asked, who] = [given.get("is"), given.get("mentions")];
  if (who !== undefined && who.toLowerCase() !== "me") {
    throw new ArgumentError("mentions: only knows me. Search for other names by their words");
  }
  const isElsewhere = NOT_WITH_STATE.some((name) => given.has(name));
  if ((asked ?? who) !== undefined && isElsewhere) {
    throw new ArgumentError("with:, in: and has: do not go with is: or mentions:");
  }
  if (asked === undefined) return who === undefined ? undefined : "mentioned";
  if (who !== undefined) throw new ArgumentError("Give is: or mentions:, not both");
  const state = ASKED_STATES.find((one) => one === asked.toLowerCase());
  if (state !== undefined) return state;
  throw new ArgumentError(`is: has to be one of ${ASKED_STATES.join(", ")}`);
}

/** Adds a limit. One without a letter or number would find more than was asked for. */
function addLimit(given: Map<Operator, string>, name: Operator, value: string): void {
  if (given.has(name)) throw new ArgumentError(`${name}: can be given once in a question`);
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
function readLimits(
  given: ReadonlyMap<Operator, string>,
  clock: TimeClock,
): ReadonlyArray<TimeRange> {
  const [on, after, before] = [given.get("on"), given.get("after"), given.get("before")];
  const hasEnds = after !== undefined || before !== undefined;
  if (on !== undefined) {
    if (hasEnds) throw new ArgumentError("on: does not go with after: or before:");
    return readTime("on", on, clock);
  }
  if (!hasEnds) return [];
  const [start = LATEST] = after === undefined ? [] : readTime("after", after, clock);
  const ends = before === undefined ? [] : readTime("before", before, clock);
  const end = ends.find(({ fromMs }) => fromMs > start.fromMs) ?? ends[0];
  const range = { fromMs: start.fromMs, toMs: end?.fromMs ?? LATEST.toMs };
  if (range.toMs > range.fromMs) return [range];
  throw new ArgumentError("before: has to be a later time than after:");
}

/** Starts a question behind a time, as in `today what changed`. Other words can start a title. */
const ASKS_WHAT = /^(?:what|who|anything)\b/i;

/** Gives what to search for: nothing for a question about all from a time or within a limit. */
function readWords(
  words: string,
  allWords: string,
  isLimited: boolean,
): Pick<Question, "words" | "allWords"> {
  if (usesAlternatives(allWords)) return { words, allWords };
  const isAsked = isQuestion(allWords) || ASKS_WHAT.test(words);
  const isAboutAll = words === "" || (isAsked && findTopic(words) === "");
  return isLimited && isAboutAll ? { words: "", allWords: "" } : { words, allWords };
}

/** Whether the words use `OR` or `-word`, which goes with nothing but words. */
function readAlternativesUse(words: ReadonlyArray<string>, given: ReadonlyMap<Operator, string>) {
  const text = words.join(" ");
  const hasAlternatives = usesAlternatives(text);
  const hasState = given.has("is") || given.has("mentions");
  if (words.some((word) => WITHOUT_LIMIT.test(word)) || (hasAlternatives && hasState)) {
    throw new ArgumentError("OR and - only go with words, not with is: or another limit");
  }
  if (words[0] === "OR" || words.at(-1) === "OR") {
    throw new ArgumentError("OR has to stand between two words");
  }
  if (hasAlternatives && given.size === 0 && readAlternatives(text).alternatives[0] === "") {
    throw new ArgumentError("- only leaves things out, so say what to find as well");
  }
  return hasAlternatives;
}

/** Takes a question apart into words and limits, such as `invoice from:ann type:mail after:mon`. */
export function readQuestion(text: string, nowMs: number): Question {
  const given = new Map<Operator, string>();
  const words: Array<string> = [];
  for (const [part, name = "", value = ""] of text.matchAll(PARTS)) {
    const operator = name.toLowerCase();
    if (NOT_HERE.has(operator) && value !== "") {
      const known = OPERATORS.map((one) => `${one}:`).join(" ");
      throw new ArgumentError(`There is no ${operator}: here. These work: ${known}`);
    }
    if (isOperator(operator)) addLimit(given, operator, value);
    else words.push(part);
  }
  const { hasLink, fileType } = readHas(given);
  const skip = Number(given.get("skip") ?? 0);
  if (!Number.isSafeInteger(skip) || skip < 0) throw new ArgumentError("skip: has to be a number");
  const free = given.get("free");
  const clock = { nowMs, isOnlyComing: free !== undefined };
  const limits = readLimits(given, clock);
  const found = limits.length > 0 ? { words, times: limits } : takeTime(words, clock);
  return {
    ...readPeople(given),
    ...readWords(found.words.join(" "), words.join(" "), found.times.length + given.size > 0),
    hasAlternatives: readAlternativesUse(words, given),
    kind: pickKind(given),
    account: given.get("account"),
    chat: given.get("in"),
    hasLink,
    fileType,
    state: readState(given),
    freeFor: free === undefined ? undefined : readLength(free),
    times: found.times,
    skip,
  };
}
