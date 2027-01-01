// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { OutOfOffice, OwnStatus } from "@airdust/contracts";

import { DAY_MS, sqlGet } from "../../../store/queryRows.ts";

const ROW_ID = "system:own-presence";
const STATE_ID = "state";

const OwnIdentity = Schema.Struct({
  /** The name of the company. */
  name: Schema.String,
  /** The mail address, which leads to the calendar. */
  address: Schema.optional(Schema.String),
});
export type OwnIdentity = typeof OwnIdentity.Type;

const OwnPresenceState = Schema.Struct({
  status: Schema.optional(OwnStatus),
  outOfOffice: Schema.optional(OutOfOffice),
  /** By account, the status it was last told and has not been told is over. */
  toldStatus: Schema.Record(Schema.String, Schema.String),
  /** The same for the time away. */
  toldOutOfOffice: Schema.Record(Schema.String, Schema.String),
  /** By account, what the app itself says of it. */
  identities: Schema.optional(Schema.Record(Schema.String, OwnIdentity)),
});
/** What the owner chose to show, and which accounts know. */
export type OwnPresenceState = typeof OwnPresenceState.Type;

/** A status as one account shows it, which can also say what is in its calendar. */
export interface StatusLine extends OwnStatus {
  readonly isMeeting?: true;
  /** What whoever writes gets, while the owner is out of office. */
  readonly reply?: string;
}

const decodeState = Schema.decodeUnknownSync(Schema.fromJsonString(OwnPresenceState));

export function readOwnPresenceState(db: DatabaseSync): OwnPresenceState {
  const row = sqlGet<{ readonly cursor_value: string }>(
    db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    ROW_ID,
    STATE_ID,
  );
  return row === undefined
    ? { toldStatus: {}, toldOutOfOffice: {} }
    : decodeState(row.cursor_value);
}

export function saveOwnPresenceState(db: DatabaseSync, state: OwnPresenceState): void {
  db.prepare(
    `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, container_id)
     DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
  ).run(ROW_ID, STATE_ID, JSON.stringify(state), Date.now());
}

/**
 * Finds until when the meeting of now takes in the calendar with this address, so that a meeting of
 * one account never says anything about another.
 */
export function findMeetingEndMs(
  db: DatabaseSync,
  address: string,
  nowMs: number,
): number | undefined {
  const row = sqlGet<{ readonly endAt: number | null }>(
    db,
    `SELECT MAX(e.end_at) AS endAt
     FROM (SELECT * FROM calendar_events
           WHERE is_long = 0 AND start_at > ?3 AND start_at <= ?2 AND end_at > ?2
           UNION ALL
           SELECT * FROM calendar_events
           WHERE is_long = 1 AND start_at <= ?2 AND end_at > ?2) e
     JOIN accounts a ON a.id = e.account_id AND a.source = 'calendar' AND a.enabled = 1
     WHERE lower(a.display_name) = lower(?1) AND e.is_all_day = 0 AND e.is_cancelled = 0
       AND e.is_free = 0 AND e.rsvp_status != 'declined'`,
    address,
    nowMs,
    nowMs - DAY_MS,
  );
  return row?.endAt ?? undefined;
}
