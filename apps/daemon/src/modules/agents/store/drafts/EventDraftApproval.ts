// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { toPlainText } from "@airdust/shared/writing/writtenText";

import { parseJsonSafe } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { findCurrentEventId, queryCalendarEvent } from "../../../calendar/store/CalendarQueries.ts";
import {
  findChangeableEvent,
  hasEdit,
  isOverwriting,
  isSameTime,
  type UnchangeableReason,
} from "../../../calendar/store/changeableEvent.ts";
import type { SeenEvent } from "../../../calendar/store/meetingPayload.ts";
import { type QueuedMeeting, rememberInRow } from "../../../calendar/store/meetingQueue.ts";
import { stageCalendarChange } from "../../../outbox/calendar/changeCalendarEvent.ts";
import { stageNewEvent } from "../../../outbox/calendar/stageNewEvent.ts";
import { readWritten } from "../../../outbox/writtenContent.ts";
import type { ApprovableDraftRow } from "../../../writing/store/draftReplyPayload.ts";
import { canInviteFrom, type DraftEvent, findInviteRoute, parseDraftEvent } from "./draftEvent.ts";

const USUAL_REMINDER_MINUTES = 10;

const UNCHANGEABLE: Readonly<Record<UnchangeableReason, string>> = {
  notFound: "This event is no longer in your calendar",
  notInCalendarYet: "This event is not in your calendar yet",
  locked: "This event was cancelled, or its calendar does not let you change it",
  hasPeople: "Other people are in this event now, so change it in the calendar",
};

const CHANGED_SINCE =
  "You changed this event after the draft was written, and approving would undo that. Change it in the calendar, or ask for the draft again";
const ALREADY_THERE = "Your calendar has all of this already, so you can discard the draft";

/** An event has plain notes, so a link in them is followed by its address. */
function readNotes(row: ApprovableDraftRow): string {
  const written = readWritten(parseJsonSafe(row.closing_written_json, undefined));
  if (written === undefined) return row.closing_text.trim();
  return toPlainText(written, { withAddresses: true }).trim();
}

/** Keeps a value only when the draft changes it, so that what the person did meanwhile stays. */
const ifNew = <T>(value: T, before: T): T | undefined => (value === before ? undefined : value);

/** Queues what a draft changes in an event that exists. */
function stageChangedEvent(
  store: StoreDb,
  row: ApprovableDraftRow,
  event: DraftEvent & { readonly changes: SeenEvent },
): QueuedMeeting {
  const { changes: seen } = event;
  const eventId = findCurrentEventId(store.db, row.account_id, seen.eventId);
  const now = findChangeableEvent(store.db, [row.account_id], eventId);
  if (typeof now === "string") throw new KnownFailure(UNCHANGEABLE[now]);
  const current = queryCalendarEvent(store.db, { id: eventId, nowMs: Date.now(), useUtc: false });
  if (current === undefined) throw new KnownFailure(UNCHANGEABLE.notFound);
  const { startAt, endAt, isAllDay } = event;
  const edit = {
    title: ifNew(row.subject.trim(), seen.title.trim()),
    description: ifNew(readNotes(row), seen.notes),
    locationName: ifNew(event.locationName, seen.locationName),
    ...(!isSameTime(event, seen) && { startAt, endAt, isAllDay }),
  };
  if (isOverwriting(now, seen, edit)) throw new KnownFailure(CHANGED_SINCE);
  if (hasEdit(now, edit)) throw new KnownFailure(ALREADY_THERE);
  return stageCalendarChange(store, { event: current, seen: now }, { ...edit, sendId: row.id });
}

/** Queues a new event of a draft, with the people and notes it has now. */
function stageAddedEvent(
  store: StoreDb,
  row: ApprovableDraftRow,
  event: DraftEvent,
): QueuedMeeting {
  const guests = parseJsonSafe<ReadonlyArray<{ readonly name: string; readonly email: string }>>(
    row.to_json,
    [],
  );
  const { senderId, ...details } = event;
  const route = findInviteRoute(store.db, row.account_id);
  if (guests.length > 0 && route !== undefined && senderId === undefined) {
    throw new KnownFailure("Choose who to invite from first");
  }
  if (guests.length > 0 && (senderId === undefined || !canInviteFrom(route, senderId))) {
    throw new KnownFailure(
      "This calendar cannot invite people from this account now. Ask for the event again.",
    );
  }
  return stageNewEvent(store, {
    ...details,
    mailAccountId: route?.kind === "mail" ? senderId : undefined,
    sendId: row.id,
    calendarAccountId: row.account_id,
    title: row.subject,
    description: readNotes(row),
    reminderMinutes: event.isAllDay ? null : USUAL_REMINDER_MINUTES,
    people: guests.map(({ name, email }) => ({ name, email })),
  });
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
  const { changes } = event;
  const queued =
    changes === undefined
      ? stageAddedEvent(store, row, event)
      : stageChangedEvent(store, row, { ...event, changes });
  rememberInRow(store, queued.outboxId, "draftId", row.id);
  rememberInRow(store, queued.outboxId, "inboxId", row.inbox_id);
  if (isSentByAgent) rememberInRow(store, queued.outboxId, "sentByAgent", 1);
  return queued;
}
