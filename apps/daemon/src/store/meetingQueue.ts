import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, MeetingChangeInput } from "@airdust/contracts";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";
import { KnownFailure } from "@airdust/shared/knownFailure";

import {
  MAIL_MEETING_KINDS,
  MEETING_KINDS,
  type MeetingTarget,
  toSeriesUid,
} from "./meetingPayload.ts";
import { readCalendarAddress } from "./MeetingQueries.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export interface QueuedMeeting {
  readonly outboxId: string;
  readonly state: string;
  readonly eventId?: string | undefined;
}

const REPLACED = "replaced";
const toOpId = (sendId: string) => `meeting-${sendId}`;

/** Finds how Teams called an event that Airdust made, as Apple Calendar only knows its own id. */
function findMadeId(db: DatabaseSync, icalUid: string): string | undefined {
  if (icalUid === "") return undefined;
  const made = sqlGet<{ readonly id: string | null }>(
    db,
    `SELECT payload_json ->> '$.made.objectId' AS id FROM outbox
     WHERE kind = ? AND state = 'confirmed'
       AND lower(payload_json ->> '$.made.icalUid') = lower(?)`,
    MEETING_KINDS.create,
    icalUid,
  );
  return made?.id ?? undefined;
}

/** What is kept of an event with something that is sent about it. */
export function describeTarget(event: CalendarEventView, db?: DatabaseSync): MeetingTarget {
  return {
    eventId: event.id,
    calendarAccountId: event.accountId,
    icalUid: [event.id, event.providerEventId].includes(event.icalUid) ? "" : event.icalUid,
    seriesUid: toSeriesUid(event.icalUid),
    title: event.title,
    startAt: event.startAt,
    endAt: event.endAt,
    isAllDay: event.isAllDay,
    isRecurring: event.isRecurring,
    organizerEmail: event.organizerEmail || (db ? readCalendarAddress(db, event) : undefined) || "",
    joinUrl: findVideoCallUrl(event) ?? event.joinUrl,
    isAlone: event.attendees.every(({ role }) => role === "You"),
    changedAt: event.changedAt ?? null,
    rsvpStatus: event.rsvpStatus,
    madeId: db && findMadeId(db, toSeriesUid(event.icalUid)),
  };
}

/** Says why nothing may be sent to a meeting right now. */
export function requireMeetingSwitches(store: StoreDb): void {
  if (!store.allowSend) throw new KnownFailure("Turn on sending first");
  if (!store.safety.allowCalendarChanges) throw new KnownFailure("Turn on calendar changes first");
}

function takeBackUnfinished(store: StoreDb, eventId: string, kinds: ReadonlyArray<string>): void {
  store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', provider_ref = ? WHERE kind IN (SELECT value FROM json_each(?))
         AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')
         AND json_extract(payload_json, '$.target.eventId') = ?`,
    )
    .run(REPLACED, JSON.stringify(kinds), eventId);
}

function findQueuedRow(store: StoreDb, sendId: string) {
  return sqlGet<QueuedMeeting & { readonly payload_json: string }>(
    store.db,
    `SELECT id AS outboxId, state, payload_json FROM outbox
     WHERE op_id = ? AND (state <> 'cancelled' OR provider_ref = ?)`,
    toOpId(sendId),
    REPLACED,
  );
}

function resolveImportedEventId(store: StoreDb, payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const made = (payload as { readonly made?: { readonly icalUid?: unknown } }).made;
  const icalUid = typeof made?.icalUid === "string" ? made.icalUid : "";
  if (icalUid === "") return undefined;
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT id FROM calendar_events WHERE ical_uid = ? LIMIT 1`,
    icalUid,
  )?.id;
}

/**
 * Finds what was queued under the same id before, so pressing a button twice sends once. What was
 * taken back can be sent again, but not what something newer took the place of.
 */
export function findQueuedMeeting(store: StoreDb, sendId: string): QueuedMeeting | undefined {
  const row = findQueuedRow(store, sendId);
  if (row === undefined) return undefined;
  const stored = parseJsonSafe<unknown>(row.payload_json, undefined);
  const eventId = row.state === "confirmed" ? resolveImportedEventId(store, stored) : undefined;
  return { outboxId: row.outboxId, state: row.state, ...(eventId !== undefined && { eventId }) };
}

function stripDeliveryFields(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null) return payload;
  const {
    call: _call,
    made: _made,
    lookalikeIds: _lookalikeIds,
    hasArrived: _hasArrived,
    ...rest
  } = payload as Record<string, unknown>;
  const target = rest["target"];
  if (typeof target !== "object" || target === null) return rest;
  const { objectId: _objectId, ...cleanTarget } = target as Record<string, unknown>;
  return { ...rest, target: cleanTarget };
}

/** Reuses an identical send, replaces an unsent one with new edits, or refuses if already sent. */
export function reuseQueuedMeeting(
  store: StoreDb,
  sendId: string,
  nextPayload: unknown,
): QueuedMeeting | undefined {
  const row = findQueuedRow(store, sendId);
  if (row === undefined) return undefined;
  const stored = parseJsonSafe<unknown>(row.payload_json, undefined);
  const eventId = row.state === "confirmed" ? resolveImportedEventId(store, stored) : undefined;
  const result: QueuedMeeting = {
    outboxId: row.outboxId,
    state: row.state,
    ...(eventId !== undefined && { eventId }),
  };
  if (
    JSON.stringify(stripDeliveryFields(stored)) === JSON.stringify(stripDeliveryFields(nextPayload))
  ) {
    return result;
  }
  if (row.state === "pending_undo" || row.state === "staged_no_send") return undefined;
  if (row.state === "confirmed" || row.state === "dispatching") {
    throw new KnownFailure("The earlier version was already sent. Reopen the event to change it.");
  }
  return result;
}

/** Cancels a prior queued create for sendId before saving directly in Calendar instead. */
export function cancelPendingCreateBySendId(store: StoreDb, sendId: string): void {
  const row = findQueuedRow(store, sendId);
  if (row === undefined) return;
  if (row.state === "confirmed") {
    throw new KnownFailure("The earlier version was already sent. Reopen the event to change it.");
  }
  if (row.state === "dispatching") throw new KnownFailure("This event is already being sent");
  if (row.state === "uncertain") {
    throw new KnownFailure(
      "Airdust cannot tell yet whether Teams created this. Look in Teams first.",
    );
  }
  if (row.state === "pending_undo" || row.state === "staged_no_send" || row.state === "failed") {
    store.db
      .prepare(`UPDATE outbox SET state = 'cancelled', provider_ref = ? WHERE id = ?`)
      .run(REPLACED, row.outboxId);
  }
}

/** Replaces an unsent conversion of a local event, or refuses when one is already in flight. */
export function replacePendingLocalCreate(store: StoreDb, replacesEventId: string): void {
  const existing = sqlGet<{ readonly state: string }>(
    store.db,
    `SELECT state FROM outbox
     WHERE kind IN (?, ?) AND state IN ('dispatching', 'uncertain', 'confirmed')
       AND json_extract(payload_json, '$.meeting.replacesEventId') = ?
     ORDER BY updated_at DESC LIMIT 1`,
    MEETING_KINDS.create,
    MAIL_MEETING_KINDS.create,
    replacesEventId,
  );
  if (existing?.state === "confirmed") {
    throw new KnownFailure("This event was already saved. Reopen it to change it.");
  }
  if (existing?.state === "dispatching") throw new KnownFailure("This event is already being sent");
  if (existing?.state === "uncertain") {
    throw new KnownFailure("Airdust cannot tell yet whether this invite went out. Check it first.");
  }
  store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', provider_ref = ?
       WHERE kind IN (?, ?) AND state IN ('pending_undo', 'staged_no_send', 'failed')
         AND json_extract(payload_json, '$.meeting.replacesEventId') = ?`,
    )
    .run(REPLACED, MEETING_KINDS.create, MAIL_MEETING_KINDS.create, replacesEventId);
}

/** Queues something for an event. It takes the place of the same kind of thing that did not go out. */
export function queue(
  store: StoreDb,
  action: {
    readonly sendId: string;
    readonly senderId: string;
    readonly kind: string;
    /** The kinds it takes the place of, when that is not only its own. */
    readonly replaces?: ReadonlyArray<string> | undefined;
    readonly summary: string;
    readonly eventId: string;
    readonly payload: unknown;
  },
): QueuedMeeting {
  requireMeetingSwitches(store);
  return store.transaction(() => {
    const address = sqlGet<{ readonly address: string }>(
      store.db,
      `SELECT address FROM accounts WHERE id = ?`,
      action.senderId,
    );
    takeBackUnfinished(store, action.eventId, action.replaces ?? [action.kind]);
    store.db
      .prepare(
        `DELETE FROM outbox WHERE op_id = ? AND state IN ('cancelled', 'pending_undo', 'staged_no_send')`,
      )
      .run(toOpId(action.sendId));
    const staged = store.stageOutboxAction({
      opId: toOpId(action.sendId),
      accountId: action.senderId,
      accountAddress: address?.address ?? "",
      kind: action.kind,
      summary: action.summary,
      payload: action.payload,
    });
    return { outboxId: staged.id, state: staged.state };
  });
}

const describePeople = (
  people: ReadonlyArray<{ readonly email: string; readonly isRoom?: boolean | undefined }>,
) =>
  people
    .map(({ email, isRoom }) => `${email.toLowerCase()}:${isRoom === true ? "room" : "person"}`)
    .toSorted()
    .join();

/** Leaves out everything that already is as asked. Turning all day on or off needs both times. */
export function keepDifferences(event: CalendarEventView, change: MeetingChangeInput) {
  const isAllDayChange = change.isAllDay !== undefined && change.isAllDay !== event.isAllDay;
  const asked = new Set(change.people?.map(({ email }) => email.toLowerCase()));
  const rooms = new Set(
    event.attendees.flatMap(({ role, email }) => (role === "Room" ? email.toLowerCase() : [])),
  );
  const releasedRooms = (change.releasedRooms ?? []).filter((email) =>
    rooms.has(email.toLowerCase()),
  );
  const invited = event.attendees
    .filter(
      ({ role, email }) =>
        role === undefined || (role === "Room" && asked.has(email.toLowerCase())),
    )
    .map(({ email, role }) => ({ email, isRoom: role === "Room" }));
  const isAsked: Record<
    Exclude<keyof MeetingChangeInput, "sendId" | "eventId" | "mailAccountId">,
    boolean
  > = {
    title: change.title !== event.title,
    startAt: isAllDayChange || change.startAt !== event.startAt,
    endAt: isAllDayChange || change.endAt !== event.endAt,
    isAllDay: isAllDayChange,
    locationName: change.locationName?.trim() !== (event.locationName ?? ""),
    description: change.description?.trim() !== event.description.trim(),
    reminderMinutes: change.reminderMinutes !== (event.reminderMinutes ?? null),
    people: describePeople(change.people ?? []) !== describePeople(invited),
    releasedRooms: releasedRooms.length > 0,
  };
  const wholeDays = isAllDayChange
    ? { startAt: change.startAt ?? event.startAt, endAt: change.endAt ?? event.endAt }
    : {};
  const differences = Object.entries({ ...change, ...wholeDays, releasedRooms }).filter(
    ([field, value]) => value !== undefined && isAsked[field as keyof typeof isAsked],
  );
  if (differences.length === 0) throw new KnownFailure("Nothing was changed");
  return {
    ...Object.fromEntries(differences),
    sendId: change.sendId,
    eventId: change.eventId,
  };
}

/** Adds something to a queued row, for when it is tried again. */
export function rememberInRow(
  store: StoreDb,
  outboxId: string,
  path: string,
  value: unknown,
): void {
  store.db
    .prepare(`UPDATE outbox SET payload_json = json_set(payload_json, ?, json(?)) WHERE id = ?`)
    .run(`$.${path}`, JSON.stringify(value), outboxId);
}
