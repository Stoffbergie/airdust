// @effect-diagnostics globalDate:off
import type { ScopedDb } from "../../store/ScopedDb.ts";
import { formatLocalIso } from "../../store/ScopedItem.ts";
import { ArgumentError } from "../callArguments.ts";
import { type Entry, type Reader, readEntryText, writeEntry, writeMeeting } from "./entryLines.ts";
import { writeNow } from "./plainLines.ts";

const DAY_MS = 86_400_000;
const MOST = 50;
const TITLES = { waiting: "WAITING FOR AN ANSWER", new: "ALSO NEW, LAST 24 HOURS" };
const NOT_ALL = `Only the first ${String(MOST)} are listed here.`;
const PAGE_LENGTHS = { waiting: 8, new: 5 };

type Section = keyof typeof TITLES;

interface SectionEntries {
  readonly entries: ReadonlyArray<Entry>;
  /** Whether there are more than can be listed. */
  readonly hasMore: boolean;
}

/** Reads where to go on: a section and how many of it were given, such as `waiting:8`. */
function readMore(
  more: string,
): { readonly section: Section; readonly offset: number } | undefined {
  if (more === "") return undefined;
  const [name, offset = ""] = more.split(":");
  const isKnown = name === "waiting" || name === "new";
  if (isKnown && /^\d{1,3}$/.test(offset)) return { section: name, offset: Number(offset) };
  throw new ArgumentError(`more has to be what the answer before gave, such as "waiting:8"`);
}

function writeSection(
  section: Section,
  { entries, hasMore, offset = 0 }: SectionEntries & { readonly offset?: number },
  reader: Reader,
): string {
  if (entries.length <= offset) return "";
  const end = offset + PAGE_LENGTHS[section];
  const lines = entries.slice(offset, end).map((entry) => writeEntry(entry, reader));
  const rest = entries.length - end;
  const more = `${String(rest)} more: look again with more "${section}:${String(end)}"`;
  const unlisted = hasMore ? NOT_ALL : "";
  return [TITLES[section], ...lines, rest > 0 ? more : unlisted]
    .filter((line) => line !== "")
    .join("\n");
}

/** Whether an event is not over. One that lasts all day has only the days it is on. */
function isStillToCome(event: Entry, now: string): boolean {
  const end = readEntryText(event, "end");
  return event["allDay"] === true ? end >= now.slice(0, 10) : end > now;
}

function writeToday({ entries: events, hasMore }: SectionEntries, reader: Reader): string {
  if (events.length === 0) return "No meetings today.";
  const coming = events.filter((event) => isStillToCome(event, reader.now));
  const endedCount = events.length - coming.length;
  const lines = coming.map((event) => writeMeeting(event, reader));
  const ended = endedCount > 0 ? [`${String(endedCount)} ended`] : [];
  return ["TODAY", ...lines, ...ended, ...(hasMore ? [NOT_ALL] : [])].join("\n");
}

/** Says in plain lines what needs the person now, or goes on with one part of that. */
export async function writeNeedsMeNow(
  scoped: ScopedDb,
  more: string,
): Promise<{ readonly text: string; readonly amount: number }> {
  const asked = readMore(more);
  const nowMs = Date.now();
  const reader = { scoped, now: formatLocalIso(nowMs) };
  const sinceMs = nowMs - DAY_MS;
  const found = await scoped.catchUp({ sinceMs, nowMs, limit: MOST, leaveOutDone: true });
  const sections = {
    waiting: { entries: found.waitingForAnswer, hasMore: found.hasMoreWaiting },
    new: { entries: found.otherNew, hasMore: found.hasMoreNew },
  };
  const amount = found.waitingForAnswer.length + found.otherNew.length + found.today.length;
  if (asked !== undefined) {
    const { section, offset } = asked;
    const text = writeSection(section, { ...sections[section], offset }, reader);
    return { text: text || "Nothing more there.", amount };
  }
  const doneCount = found.doneCount ?? 0;
  const parts = [
    writeNow(nowMs),
    writeSection("waiting", sections.waiting, reader) || "Nobody waits for an answer.",
    writeToday({ entries: found.today, hasMore: found.hasMoreToday }, reader),
    writeSection("new", sections.new, reader),
    doneCount > 0 ? `${String(doneCount)} more came in and are dealt with.` : "",
  ];
  return { text: parts.filter((part) => part !== "").join("\n\n"), amount };
}
