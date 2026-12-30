import { stageNewEvent } from "../outbox/stageNewEvent.ts";
import { parseDraftEvent } from "./draftEvent.ts";
import type { ApprovableDraftRow } from "./draftReplyPayload.ts";
import { type QueuedMeeting, rememberInRow } from "./meetingQueue.ts";
import { parseJsonSafe } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const USUAL_REMINDER_MINUTES = 10;

/**
 * Queues the event of an approved draft, with the people and notes it has now. The row says which
 * draft it was, so that the permission of its connection is asked again when it goes out.
 */
export function stageEventDraft(
  store: StoreDb,
  row: ApprovableDraftRow,
  { isSentByAgent = false }: { readonly isSentByAgent?: boolean | undefined } = {},
): QueuedMeeting {
  const event = parseDraftEvent(row.event_json);
  if (event === undefined) throw new Error("This event can no longer be read");
  const guests = parseJsonSafe<ReadonlyArray<{ readonly name: string; readonly email: string }>>(
    row.to_json,
    [],
  );
  const queued = stageNewEvent(store, {
    ...event,
    sendId: row.id,
    calendarAccountId: row.account_id,
    title: row.subject,
    description: row.closing_text.trim(),
    reminderMinutes: event.isAllDay ? null : USUAL_REMINDER_MINUTES,
    people: guests.map(({ name, email }) => ({ name, email })),
  });
  rememberInRow(store, queued.outboxId, "draftId", row.id);
  rememberInRow(store, queued.outboxId, "inboxId", row.inbox_id);
  if (isSentByAgent) rememberInRow(store, queued.outboxId, "sentByAgent", 1);
  return queued;
}
