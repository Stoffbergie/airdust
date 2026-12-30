import * as Schema from "effect/Schema";

import type { CalendarEventView, MeetingChangeInput } from "@airdust/contracts";
import { replaceNotes } from "@airdust/shared/calendarLinks";
import { KnownFailure } from "@airdust/shared/knownFailure";

import { findStoredEvent } from "../store/CalendarQueries.ts";
import { CALENDAR_CHANGE_KIND, ChangePayload } from "../store/meetingPayload.ts";
import { findLastSend } from "../store/MeetingQueries.ts";
import {
  describeTarget,
  keepDifferences,
  queue,
  type QueuedMeeting,
  rememberInRow,
} from "../store/meetingQueue.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const isChange = Schema.is(ChangePayload);

/** A whole day ends at midnight or in the second before it, depending on who wrote it down. */
const END_MARGIN_MS = 2000;

/** Queues a change to an own event that nobody else is in, so only the calendar hears of it. */
export function stageCalendarChange(
  store: StoreDb,
  event: CalendarEventView,
  input: MeetingChangeInput,
): QueuedMeeting {
  const last = findLastSend(store.db, event.id);
  if (last?.state === "pending_undo" || last?.state === "dispatching") {
    throw new KnownFailure("The last change to this event is still on its way");
  }
  const description =
    input.description === undefined
      ? undefined
      : replaceNotes(event.description, input.description).trim();
  return queue(store, {
    sendId: input.sendId,
    senderId: event.accountId,
    kind: CALENDAR_CHANGE_KIND,
    summary: `Change ${input.title ?? event.title}`,
    eventId: event.id,
    payload: {
      target: describeTarget(event),
      change: keepDifferences(event, { ...input, description }),
    },
  });
}

/** Whether the event in the calendar has everything that was asked. */
function hasChange(store: StoreDb, { target, change }: ChangePayload): boolean {
  const event = findStoredEvent(store.db, target.eventId);
  if (event === undefined) return false;
  const isSameEnd = Math.abs((change.endAt ?? event.end_at) - event.end_at) <= END_MARGIN_MS;
  const pairs = [
    [change.title, event.title],
    [change.startAt, event.start_at],
    [change.isAllDay, event.is_all_day === 1],
    [change.locationName, event.location_name ?? ""],
    [change.description?.trim(), event.description.trim()],
  ];
  return isSameEnd && pairs.every(([asked, now]) => asked === undefined || asked === now);
}

/** Looks whether the calendar took a change after all. It can be tried again when it did not. */
export function settleUncertainChange(
  store: StoreDb,
  outboxId: string,
  payload: Record<string, unknown>,
): void {
  const isThere = isChange(payload) && hasChange(store, payload);
  if (isThere) rememberInRow(store, outboxId, "made", {});
  store.db
    .prepare(`UPDATE outbox SET state = ?, provider_ref = ? WHERE id = ? AND state = 'uncertain'`)
    .run(isThere ? "confirmed" : "failed", isThere ? "calendar" : "error:calendar", outboxId);
  store.bumpRevision();
}
