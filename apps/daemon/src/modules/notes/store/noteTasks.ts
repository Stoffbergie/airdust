import type { NoteBlock, NoteSpan } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inbox/inboxTime";
import { readItemLink } from "@airdust/shared/links/itemLink";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { type ReminderDue, resolveDueTime } from "../../reminders/store/reminderDue.ts";
import { readOwnNote, saveOwnNote } from "./OwnNotes.ts";

const DAYS_UNTIL_DATE_IS_NAMED = 3 * 86_400_000;

/** A reminder as Apple Reminders has it now. */
export interface ReminderState {
  readonly reminderId: string;
  readonly isDone: boolean;
  /** Left out for a reminder without a time. */
  readonly due?: ReminderDue | undefined;
}

function isLinkTo(span: NoteSpan, reminderId: string): boolean {
  const place = readItemLink(span.href);
  return place?.source === "reminders" && place.targetId === reminderId;
}

/** Says the day by its date, as a note is read on other days. */
function describeDue(due: ReminderDue | undefined): string {
  if (due === undefined) return "Reminder";
  const time = resolveDueTime(due);
  const day = formatDayLabel(time, time - DAYS_UNTIL_DATE_IS_NAMED);
  return due.isAllDay ? day : `${day} ${formatClock(time)}`;
}

/** Takes the link away with the space that was put in front of it. */
function dropLink(spans: ReadonlyArray<NoteSpan>, reminderId: string): ReadonlyArray<NoteSpan> {
  return spans.flatMap((span, index) => {
    if (isLinkTo(span, reminderId)) return [];
    const next = spans[index + 1];
    const isBeforeLink = next !== undefined && isLinkTo(next, reminderId);
    if (!isBeforeLink || span.href !== undefined) return [span];
    const text = span.text.replace(/ $/, "");
    return text === "" ? [] : [{ ...span, text }];
  });
}

type Spans = ReadonlyArray<NoteSpan>;

/** Changes the words of a line, or of each cell of a table. */
function changeSpans(block: NoteBlock, change: (spans: Spans) => Spans): NoteBlock {
  const rows = block.rows?.map((row) => row.map(change));
  return { ...block, spans: change(block.spans), ...(rows !== undefined && { rows }) };
}

function followInLine(block: NoteBlock, { reminderId, isDone, due }: ReminderState): NoteBlock {
  const text = describeDue(due);
  const changed = changeSpans(block, (spans) =>
    spans.map((span) => (isLinkTo(span, reminderId) ? { ...span, text } : span)),
  );
  return block.kind === "check" ? { ...changed, isDone } : changed;
}

function hasLinkTo({ spans, rows = [] }: NoteBlock, reminderId: string): boolean {
  return [spans, ...rows.flat()].some((part) => part.some((span) => isLinkTo(span, reminderId)));
}

/** Changes the line of a note that a reminder was made from, if there is one. */
function changeLineOf(
  store: StoreDb,
  reminderId: string,
  options: { readonly change: (line: NoteBlock) => NoteBlock; readonly nowMs: number },
): void {
  const link = sqlGet<{ readonly item_id: string }>(
    store.db,
    `SELECT item_id FROM reminder_links WHERE reminder_id = ?`,
    reminderId,
  );
  const noteId = link?.item_id.replace(/^item-/, "");
  const note = noteId === undefined ? undefined : readOwnNote(store.db, noteId);
  if (note === undefined) return;
  const blocks = note.blocks.map((block) =>
    hasLinkTo(block, reminderId) ? options.change(block) : block,
  );
  saveOwnNote(
    store,
    { id: note.id, baseRevision: note.revision ?? 0, title: note.title, blocks },
    options.nowMs,
  );
}

/** Gives the line that a reminder was made from the tick and the time of that reminder. */
export function followReminder(store: StoreDb, reminder: ReminderState, nowMs: number): void {
  changeLineOf(store, reminder.reminderId, {
    change: (line) => followInLine(line, reminder),
    nowMs,
  });
}

/**
 * Makes the line of a reminder an ordinary one that keeps its tick. Only for a reminder that Apple
 * Reminders deleted, so that it cannot be undone any more.
 */
export function releaseDeletedReminder(store: StoreDb, reminderId: string, nowMs: number): void {
  changeLineOf(store, reminderId, {
    change: (line) => changeSpans(line, (spans) => dropLink(spans, reminderId)),
    nowMs,
  });
}
