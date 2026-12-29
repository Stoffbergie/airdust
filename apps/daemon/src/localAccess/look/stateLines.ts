// @effect-diagnostics globalDate:off
import type { EntryState } from "../../store/scopedStates.ts";
import { foldText } from "../../store/searchText.ts";
import { describeList } from "../describeUse.ts";
import { type Entry, type Reader, readEntryText, writeEntry } from "./entryLines.ts";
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
  open: "open reminders",
  done: "done reminders",
  mentioned: "messages that mention you",
};

/** What to list, and of which accounts. */
interface StateRequest {
  readonly question: Question;
  readonly state: EntryState;
  readonly accountIds: ReadonlyArray<string> | undefined;
  readonly nowMs: number;
}

/** Whether some fields of an entry have all of these words, also as a part of longer ones. */
function hasWords(entry: Entry, keys: ReadonlyArray<string>, words: string): boolean {
  const text = foldText(keys.map((key) => readEntryText(entry, key)).join(" "));
  const wanted = foldText(words.replaceAll('"', "")).split(" ");
  return wanted.every((word) => text.includes(word));
}

/** What a time is about: when a reminder is due, when something comes back, or when it came. */
const TIME_KEYS: Partial<Record<EntryState, string>> = { open: "dueAt", snoozed: "until" };

function isFromTime(entry: Entry, { times }: Question, state: EntryState): boolean {
  if (times.length === 0) return true;
  const at = readEntryText(entry, TIME_KEYS[state] ?? "at");
  if (at === "") return false;
  const atMs = new Date(at.length === 10 ? `${at}T00:00` : at).getTime();
  return times.some(({ fromMs, toMs }) => atMs >= fromMs && atMs < toMs);
}

function createFilter({ question, state, accountIds }: StateRequest) {
  const { words, from = "", kind } = question;
  return (entry: Entry): boolean => {
    const entryKind = readEntryText(entry, "kind");
    return (
      (kind === undefined || (ASKED_KINDS[entryKind] ?? entryKind) === kind) &&
      (accountIds?.includes(readEntryText(entry, "accountId")) ?? true) &&
      hasWords(entry, ["from", "fromEmail"], from) &&
      hasWords(entry, ["from", "title", "snippet"], words) &&
      isFromTime(entry, question, state)
    );
  };
}

/** Lists what is unread, flagged, done and so on, and says how many there are. */
export async function writeInState(
  text: string,
  request: StateRequest,
  reader: Reader,
): Promise<string> {
  const { question, state, nowMs } = request;
  const { scoped } = reader;
  const all = await scoped.listByState({ state, nowMs });
  const found = all.filter(createFilter(request));
  const shown = found.slice(question.skip, question.skip + RESULTS);
  scoped.recordUse(describeList("inbox", shown.length));
  const name = NAMES[state] ?? state;
  if (shown.length === 0) return `Nothing found for ${quote(text)}.`;
  return joinParts(
    [
      `${name}: ${String(found.length)}`,
      ...shown.map((entry) => writeEntry(entry, reader)),
      found.length > question.skip + RESULTS ? goOn(text, question) : "",
    ],
    "\n",
  );
}
