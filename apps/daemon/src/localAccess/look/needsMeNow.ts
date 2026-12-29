// @effect-diagnostics globalDate:off
import type { ScopedDb } from "../../store/ScopedDb.ts";
import { formatLocalIso } from "../../store/ScopedItem.ts";
import { ArgumentError } from "../callArguments.ts";
import {
  type Entry,
  type Reader,
  isLater,
  readEntryId,
  readEntryText,
  shortenEntryId,
  writeEntry,
  writeMeeting,
} from "./entryLines.ts";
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

/** Where to go on: after which entry, and how many were given up to that one. */
interface NextPart {
  readonly section: Section;
  readonly lastId: string;
  readonly count: number;
}

/** Reads where to go on, such as `waiting:m4+8`. */
function readMore(more: string): NextPart | undefined {
  if (more === "") return undefined;
  const [, name, lastId = "", count] = /^(waiting|new):([a-z]\d+)\+(\d{1,3})$/.exec(more) ?? [];
  if (name === "waiting" || name === "new") return { section: name, lastId, count: Number(count) };
  throw new ArgumentError(`more has to be what the answer before gave, such as "waiting:m4+8"`);
}

/** Finds how many entries to skip. The last one that was given can be gone from the list by now. */
function findOffset(entries: ReadonlyArray<Entry>, next: NextPart, { scoped }: Reader): number {
  const lastId = scoped.resolveId(next.lastId);
  const index = entries.findIndex((entry) => readEntryId(entry) === lastId);
  return index < 0 ? next.count - 1 : index + 1;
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
  const last = entries[end - 1];
  const next = last && `${section}:${shortenEntryId(last, reader)}+${String(end)}`;
  const more = `${String(rest)}${hasMore ? " or more" : ""} more: look again with more "${next}"`;
  const unlisted = hasMore ? NOT_ALL : "";
  return [TITLES[section], ...lines, rest > 0 ? more : unlisted]
    .filter((line) => line !== "")
    .join("\n");
}

/** Whether an event is not over. One that lasts all day has only the days it is on. */
function isStillToCome(event: Entry, now: string): boolean {
  const end = readEntryText(event, "end");
  return event["allDay"] === true ? end >= now.slice(0, 10) : isLater(end, now);
}

function writeToday({ entries: events, hasMore }: SectionEntries, reader: Reader): string {
  const nowMs = Date.parse(reader.now);
  const isReadable =
    reader.scoped.calendar.listBusyTimes({ fromMs: nowMs, toMs: nowMs + 1 }) !== undefined;
  if (!isReadable) return "No calendar can be read here, so meetings are not known.";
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
    const { section } = asked;
    const offset = findOffset(sections[section].entries, asked, reader);
    const text = writeSection(section, { ...sections[section], offset }, reader);
    return { text: text || "Nothing more there.", amount };
  }
  const doneCount = found.doneCount ?? 0;
  const parts = [
    writeNow(nowMs),
    writeSection("waiting", sections.waiting, reader) || "Nobody waits for an answer.",
    writeToday({ entries: found.today, hasMore: found.hasMoreToday }, reader),
    writeSection("new", sections.new, reader),
    doneCount > 0 ? `${String(doneCount)} more came in and are dealt with or put off.` : "",
  ];
  return { text: parts.filter((part) => part !== "").join("\n\n"), amount };
}
