import { MEETING_KINDS } from "./meetingPayload.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export interface QueuedMeeting {
  readonly outboxId: string;
  readonly state: string;
  readonly eventId?: string | undefined;
}

const REPLACED = "replaced";
const toOpId = (sendId: string) => `meeting-${sendId}`;

/** Says why nothing may be sent to a meeting right now. */
export function requireMeetingSwitches(store: StoreDb): void {
  if (!store.allowSend) throw new Error("Turn on sending first");
  if (!store.safety.allowCalendarChanges) throw new Error("Turn on calendar changes first");
}

function takeBackUnfinished(store: StoreDb, eventId: string, kind: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', provider_ref = ? WHERE kind = ?
         AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')
         AND json_extract(payload_json, '$.target.eventId') = ?`,
    )
    .run(REPLACED, kind, eventId);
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
    throw new Error("The earlier version was already sent. Reopen the event to change it.");
  }
  return result;
}

/** Cancels a prior queued create for sendId before saving directly in Calendar instead. */
export function cancelPendingCreateBySendId(store: StoreDb, sendId: string): void {
  const row = findQueuedRow(store, sendId);
  if (row === undefined) return;
  if (row.state === "confirmed") {
    throw new Error("The earlier version was already sent. Reopen the event to change it.");
  }
  if (row.state === "dispatching") throw new Error("This event is already being sent");
  if (row.state === "uncertain") {
    throw new Error("Airdust cannot tell yet whether Teams created this. Look in Teams first.");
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
     WHERE kind = ? AND state IN ('dispatching', 'uncertain', 'confirmed')
       AND json_extract(payload_json, '$.meeting.replacesEventId') = ?
     ORDER BY updated_at DESC LIMIT 1`,
    MEETING_KINDS.create,
    replacesEventId,
  );
  if (existing?.state === "confirmed") {
    throw new Error("This event was already saved. Reopen it to change it.");
  }
  if (existing?.state === "dispatching") throw new Error("This event is already being sent");
  if (existing?.state === "uncertain") {
    throw new Error("Airdust cannot tell yet whether Teams created this. Look in Teams first.");
  }
  store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', provider_ref = ?
       WHERE kind = ? AND state IN ('pending_undo', 'staged_no_send', 'failed')
         AND json_extract(payload_json, '$.meeting.replacesEventId') = ?`,
    )
    .run(REPLACED, MEETING_KINDS.create, replacesEventId);
}

/** Stages a meeting outbox row, cancelling any superseded unsent row for the same event. */
export function queueMeetingAction(
  store: StoreDb,
  action: {
    readonly sendId: string;
    readonly teamsAccountId: string;
    readonly kind: string;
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
      action.teamsAccountId,
    );
    takeBackUnfinished(store, action.eventId, action.kind);
    store.db
      .prepare(
        `DELETE FROM outbox WHERE op_id = ? AND state IN ('cancelled', 'pending_undo', 'staged_no_send')`,
      )
      .run(toOpId(action.sendId));
    const staged = store.stageOutboxAction({
      opId: toOpId(action.sendId),
      accountId: action.teamsAccountId,
      accountAddress: address?.address ?? "",
      kind: action.kind,
      summary: action.summary,
      payload: action.payload,
    });
    return { outboxId: staged.id, state: staged.state };
  });
}
