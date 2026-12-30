import { KnownFailure } from "@airdust/shared/knownFailure";
import { toPlainText } from "@airdust/shared/writtenText";

import { stageNewEvent } from "../outbox/stageNewEvent.ts";
import { readWritten } from "../outbox/writtenContent.ts";
import { canInviteFrom, findInviteRoute, parseDraftEvent } from "./draftEvent.ts";
import type { ApprovableDraftRow } from "./draftReplyPayload.ts";
import { type QueuedMeeting, rememberInRow } from "./meetingQueue.ts";
import { parseJsonSafe } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const USUAL_REMINDER_MINUTES = 10;

/** An event has plain notes, so a link in them is followed by its address. */
function readNotes(row: ApprovableDraftRow): string {
  const written = readWritten(parseJsonSafe(row.closing_written_json, undefined));
  if (written === undefined) return row.closing_text.trim();
  return toPlainText(written, { withAddresses: true }).trim();
}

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
  if (event === undefined) throw new KnownFailure("This event can no longer be read");
  const guests = parseJsonSafe<ReadonlyArray<{ readonly name: string; readonly email: string }>>(
    row.to_json,
    [],
  );
  const { senderId, ...details } = event;
  const route = findInviteRoute(store.db, row.account_id);
  if (guests.length > 0 && (senderId === undefined || !canInviteFrom(route, senderId))) {
    throw new KnownFailure(
      "This calendar cannot invite people from the address shown here. Ask for the event again.",
    );
  }
  const queued = stageNewEvent(store, {
    ...details,
    mailAccountId: route?.kind === "mail" ? senderId : undefined,
    sendId: row.id,
    calendarAccountId: row.account_id,
    title: row.subject,
    description: readNotes(row),
    reminderMinutes: event.isAllDay ? null : USUAL_REMINDER_MINUTES,
    people: guests.map(({ name, email }) => ({ name, email })),
  });
  rememberInRow(store, queued.outboxId, "draftId", row.id);
  rememberInRow(store, queued.outboxId, "inboxId", row.inbox_id);
  if (isSentByAgent) rememberInRow(store, queued.outboxId, "sentByAgent", 1);
  return queued;
}
