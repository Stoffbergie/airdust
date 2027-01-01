import type { NoteBlock, NoteSpan } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";
import { readItemLink } from "@airdust/shared/itemLink";

import { readOwnNote, saveOwnNote } from "./OwnNotes.ts";
import { sqlGet } from "./queryRows.ts";
import { type ReminderDue, resolveDueTime } from "./reminderDue.ts";
import type { StoreDb } from "./StoreDb.ts";

const DAYS_UNTIL_DATE_IS_NAMED = 3 * 86_400_000;

/** A reminder as Apple Reminders has it now. */
export interface ReminderState {
  readonly reminderId: string;
  readonly isDone: boolean;
  /** Left out for a reminder without a time. */
  readonly due?: ReminderDue | undefined;
  /** Apple Reminders deleted it, so that it cannot be undone any more. */
  readonly isDeleted: boolean;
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

function followInLine(block: NoteBlock, reminder: ReminderState): NoteBlock {
  const { reminderId, isDone, due, isDeleted } = reminder;
  if (!block.spans.some((span) => isLinkTo(span, reminderId))) return block;
  if (isDeleted) {
    return { ...block, spans: dropLink(block.spans, reminderId) };
  }
  const text = describeDue(due);
  const spans = block.spans.map((span) => (isLinkTo(span, reminderId) ? { ...span, text } : span));
  return block.kind === "check" ? { ...block, spans, isDone } : { ...block, spans };
}

/**
 * Gives the line of a note that a reminder was made from the tick and the time of that reminder.
 * The line of a deleted reminder becomes an ordinary one and keeps its tick.
 */
export function followReminder(store: StoreDb, reminder: ReminderState, nowMs: number): void {
  const link = sqlGet<{ readonly item_id: string }>(
    store.db,
    `SELECT item_id FROM reminder_links WHERE reminder_id = ?`,
    reminder.reminderId,
  );
  const note =
    link === undefined ? undefined : readOwnNote(store.db, link.item_id.replace(/^item-/, ""));
  if (note === undefined) return;
  const blocks = note.blocks.map((block) => followInLine(block, reminder));
  saveOwnNote(
    store,
    { id: note.id, baseRevision: note.revision ?? 0, title: note.title, blocks },
    nowMs,
  );
}
