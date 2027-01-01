import type { CalendarEventView, MeetingChangeInput } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { replaceNotes } from "@airdust/shared/calendar/calendarLinks";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { findCurrentEventId, findStoredEvent } from "../../calendar/store/CalendarQueries.ts";
import {
  describeSeen,
  findChangeableEvent,
  hasEdit,
  isOverwriting,
} from "../../calendar/store/changeableEvent.ts";
import {
  CALENDAR_CHANGE_KIND,
  type ChangePayload,
  isChange,
  type SeenEvent,
} from "../../calendar/store/meetingPayload.ts";
import { findLastSend } from "../../calendar/store/MeetingQueries.ts";
import {
  describeTarget,
  keepDifferences,
  queue,
  type QueuedMeeting,
  rememberInRow,
} from "../../calendar/store/meetingQueue.ts";

/**
 * Queues a change to an own event that nobody else is in, so only the calendar hears of it. An
 * earlier one that did not go out stays, because it can be about something else.
 */
export function stageCalendarChange(
  store: StoreDb,
  { event, seen }: { readonly event: CalendarEventView; readonly seen: SeenEvent },
  edit: Omit<MeetingChangeInput, "eventId">,
): QueuedMeeting {
  const last = findLastSend(store.db, event.id);
  if (last?.state === "pending_undo" || last?.state === "dispatching") {
    throw new KnownFailure("The last change to this event is still on its way");
  }
  const description =
    edit.description === undefined
      ? undefined
      : replaceNotes(event.description, edit.description).trim();
  return queue(store, {
    sendId: edit.sendId,
    senderId: event.accountId,
    kind: CALENDAR_CHANGE_KIND,
    replaces: [],
    summary: `Change ${edit.title || event.title || "an event"}`,
    eventId: event.id,
    payload: {
      target: describeTarget(event),
      change: keepDifferences(event, { ...edit, description, eventId: event.id }),
      seen,
    },
  });
}

/** Finds the event that a queued change is about, wherever it was moved to in its calendar. */
export function findChangeTarget(
  store: StoreDb,
  { target }: ChangePayload,
  accountId: string,
): string {
  return findCurrentEventId(store.db, accountId, target.eventId);
}

/** Says why a change that waited may not be saved any more, or nothing when it may. */
export function findChangeObstacle(
  store: StoreDb,
  { change, seen }: ChangePayload,
  { accountId, eventId }: { readonly accountId: string; readonly eventId: string },
): string | undefined {
  const now = findChangeableEvent(store.db, [accountId], eventId);
  if (now === "notFound") return "error:gone";
  if (typeof now === "string") return "error:changed_since";
  return seen !== undefined && isOverwriting(now, seen, change) ? "error:changed_since" : undefined;
}

/**
 * Looks whether the calendar took a change after all. It can be tried again when it did not. When
 * others still have to be told by mail, only that is left once the calendar has it.
 */
export function settleUncertainChange(
  store: StoreDb,
  held: { readonly id: string; readonly accountId: string; readonly isToldByMail: boolean },
  payload: Record<string, unknown>,
): void {
  if (!isChange(payload)) throw new KnownFailure("This change can no longer be read");
  const { target, change } = payload;
  const eventId = findChangeTarget(store, payload, target.calendarAccountId ?? held.accountId);
  const event = findStoredEvent(store.db, eventId);
  const hasReminder =
    change.reminderMinutes === undefined || change.reminderMinutes === event?.reminder_minutes;
  const isThere = event !== undefined && hasReminder && hasEdit(describeSeen(event), change);
  if (isThere) {
    if (held.isToldByMail) rememberInRow(store, held.id, "isSaved", true);
    else rememberInRow(store, held.id, "made", {});
    rememberInRow(store, held.id, "target.eventId", eventId);
  }
  const saved = held.isToldByMail
    ? ({ state: "failed", providerRef: null } as const)
    : ({ state: "confirmed", providerRef: "calendar" } as const);
  const outcome = isThere ? saved : { state: "failed", providerRef: "error:calendar" };
  store.db
    .prepare(`UPDATE outbox SET state = ?, provider_ref = ? WHERE id = ? AND state = 'uncertain'`)
    .run(outcome.state, outcome.providerRef, held.id);
  store.bumpRevision();
}
