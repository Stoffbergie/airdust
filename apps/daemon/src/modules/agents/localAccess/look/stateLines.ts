import { isMe, readWholeAddress } from "../../../search/searchNarrowing.ts";
import { foldText } from "../../../search/searchText.ts";
import { findTopic, readWhoWrote } from "../../scoped/scopedSearchWords.ts";
// @effect-diagnostics globalDate:off
import type { EntryState } from "../../scoped/scopedStates.ts";
import { ArgumentError } from "../callArguments.ts";
import { describeList } from "../describeUse.ts";
import { type Entry, type Reader, readEntryText, writeEntry } from "./entryLines.ts";
import { describeMissing, type Kind } from "./missingLines.ts";
import { joinParts, quote } from "./plainLines.ts";
import type { Question } from "./question.ts";
import { goOn, RESULTS } from "./resultLines.ts";

/** What the question calls the kinds that entries name otherwise. */
const ASKED_KINDS: Partial<Record<string, string>> = {
  channel: "chat",
  calendar: "event",
  agent: "draft",
};
const NAMES: Partial<Record<EntryState, string>> = {
  waiting: "waiting for an answer",
  owed: "asked in the last 30 days, without an answer",
  open: "open reminders",
  done: "done reminders",
  mentioned: "messages that mention you",
};

/** What can be in a state. Any other state is one of the inbox, which has no notes. */
const KINDS: Partial<Record<EntryState, ReadonlyArray<Kind>>> = {
  waiting: ["mail", "chat", "event"],
  owed: ["mail", "chat"],
  mentioned: ["chat"],
  open: ["reminder"],
  done: ["reminder"],
};

/** What to list, and of which accounts. */
interface StateRequest {
  readonly question: Question;
  readonly state: EntryState;
  readonly accountIds: ReadonlyArray<string> | undefined;
  readonly nowMs: number;
}

/** Whether an entry has all of these words, also as a part of longer ones, and what is in quotes. */
function hasWords(entry: Entry, words: string): boolean {
  const text = foldText(
    ["from", "title", "snippet"].map((key) => readEntryText(entry, key)).join(" "),
  );
  const wanted = words.match(/"[^"]*"|\S+/g) ?? [];
  return wanted.every((part) => text.includes(foldText(part.replaceAll('"', ""))));
}

/**
 * Whether an entry is from the person with this address, or with a name that starts like this. A
 * draft is from nobody, and says who it is for.
 */
function isFrom(entry: Entry, who: string): boolean {
  if (entry["kind"] === "agent") return false;
  const address = readWholeAddress(who);
  const email = readEntryText(entry, "fromEmail");
  if (address !== undefined) return email.toLowerCase() === address;
  const inviter = entry["kind"] === "calendar" ? readEntryText(entry, "title") : "";
  const mailbox = email.split("@", 1);
  const names = foldText([readEntryText(entry, "from"), inviter, ...mailbox].join(" ")).split(
    /[ ._-]/,
  );
  return foldText(who)
    .split(" ")
    .every((word) => names.some((name) => name.startsWith(word)));
}

/** What a time is about: when a reminder is due, when something comes back, or when it came. */
const TIME_KEYS: Partial<Record<EntryState, string>> = { open: "dueAt", snoozed: "until" };

/** Times are written without their milliseconds. */
const SECOND_MS = 1000;

function isFromTime(entry: Entry, { times }: Question, state: EntryState): boolean {
  if (times.length === 0) return true;
  const at = readEntryText(entry, TIME_KEYS[state] ?? "at");
  if (at === "") return false;
  const atMs = new Date(at.length === 10 ? `${at}T00:00` : at).getTime();
  return times.some(({ fromMs, toMs }) => atMs + SECOND_MS > fromMs && atMs < toMs);
}

/** Finds what was asked of a person, whose name stands behind `to`, or who has this address. */
function createReceiverFilter({ question, nowMs }: StateRequest, { scoped }: Reader) {
  const { person } = question;
  if (person === undefined) return () => true;
  const address = readWholeAddress(person);
  if (address === undefined) return (entry: Entry) => isFrom(entry, person);
  const { chatIds } = scoped.findPeople({ who: person, nowMs });
  return (entry: Entry) =>
    chatIds.includes(readEntryText(entry, "chatId")) ||
    readEntryText(entry, "from")
      .toLowerCase()
      .split(/[\s,<>]+/)
      .includes(address);
}

function createFilter(request: StateRequest, reader: Reader) {
  const { question, state } = request;
  const { from, kind } = question;
  const words = findTopic(question.words);
  const isTo = createReceiverFilter(request, reader);
  return (entry: Entry): boolean => {
    const entryKind = readEntryText(entry, "kind");
    return (
      (kind === undefined || (ASKED_KINDS[entryKind] ?? entryKind) === kind) &&
      (from === undefined || isMe(from) || isFrom(entry, from)) &&
      isTo(entry) &&
      hasWords(entry, words) &&
      isFromTime(entry, question, state)
    );
  };
}

/** Gives what someone wrote when that is asked, as in `did ann reply`. */
function filterByWriter(
  entries: ReadonlyArray<Entry>,
  request: StateRequest,
  reader: Reader,
): ReadonlyArray<Entry> {
  const { question, state } = request;
  const hasPeople = (question.from ?? question.person) !== undefined;
  const wrote = hasPeople || state === "owed" ? undefined : readWhoWrote(question.words);
  if (wrote === undefined) return [];
  const writtenBy = { ...question, from: wrote.from, words: wrote.topic };
  return entries.filter(createFilter({ ...request, question: writtenBy }, reader));
}

/** Says that nothing was found, and what was not looked at. */
function writeNothing(text: string, request: StateRequest, reader: Reader): string {
  const { question, state, accountIds } = request;
  const possible = KINDS[state] ?? ["mail", "chat", "event", "reminder"];
  const kinds = possible.filter((kind) => question.kind === undefined || kind === question.kind);
  return joinParts(
    [
      `Nothing found for ${quote(text)}.`,
      question.words === "" ? "" : "Only names, subjects and first lines were searched.",
      describeMissing({ kinds, accountIds }, reader),
    ],
    " ",
  );
}

/** An answer to a question, and whether it is more than that there is nothing. */
export interface Answer {
  readonly text: string;
  readonly isFound: boolean;
}

/** Lists what is unread, flagged, done and so on, and says how many there are. */
export async function writeInState(
  text: string,
  request: StateRequest,
  reader: Reader,
): Promise<Answer> {
  const { question, state, accountIds, nowMs } = request;
  if (state !== "owed" && isMe(question.from ?? "")) {
    throw new ArgumentError("from:me does not go with is:, which is about what others sent");
  }
  if (state === "owed" && question.from !== undefined && !isMe(question.from)) {
    throw new ArgumentError(
      "is:owed lists what the person asked. Use to: for whom they asked, like to:ann",
    );
  }
  const { scoped } = reader;
  const all = await scoped.listByState({ state, nowMs, onlyIn: accountIds, kind: question.kind });
  const written = filterByWriter(all, request, reader);
  const found = written.length > 0 ? written : all.filter(createFilter(request, reader));
  const shown = found.slice(question.skip, question.skip + RESULTS);
  scoped.recordUse(describeList("inbox", shown.length));
  const name = NAMES[state] ?? state;
  if (shown.length === 0) return { text: writeNothing(text, request, reader), isFound: false };
  const list = joinParts(
    [
      `${name}: ${String(found.length)}`,
      ...shown.map((entry) => writeEntry(entry, reader)),
      found.length > question.skip + RESULTS ? goOn(text, question) : "",
    ],
    "\n",
  );
  return { text: list, isFound: true };
}
