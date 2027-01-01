// @effect-diagnostics globalDate:off
import { ANSWERED_MEANWHILE } from "../modules/outbox/waitReasons.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const NETWORK_ID = "system:network";
const AWAY_ID = "away";
const DAY_MS = 86_400_000;
const WATCHED_DAYS = 14;
const MAX_MOVED = 200;
/** After this long, what happened during an earlier time offline is not worth showing any more. */
const FORGET_AFTER_MS = DAY_MS / 2;

export interface FrozenMovedEvent {
  readonly id: string;
  readonly accountId: string;
  readonly title: string;
  readonly startsAt: number;
}

/** The last time without a connection. */
export interface TimeAway {
  readonly fromMs: number;
  /** Not set while there is still no connection. */
  readonly backAtMs?: number | undefined;
  /** When the coming events started before, to notice the ones that moved. */
  readonly startsByEvent: Readonly<Record<string, number>>;
  /** Snapshot of moved events captured when catch-up finishes so later moves are excluded. */
  readonly movedEvents?: ReadonlyArray<FrozenMovedEvent> | undefined;
}

/** Names event `e` so that it is found again after it moved, which gives a single one a new id. */
const EVENT_KEY_SQL = `IIF(e.is_recurring = 1, e.id, e.account_id || ' ' || e.provider_event_id)`;

export function readTimeAway(store: StoreDb): TimeAway | undefined {
  const row = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    NETWORK_ID,
    AWAY_ID,
  );
  return parseJsonSafe<TimeAway | undefined>(row?.cursor_value ?? "", undefined);
}

function writeTimeAway(store: StoreDb, away: TimeAway): void {
  store.db
    .prepare(
      `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id, container_id)
       DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
    )
    .run(NETWORK_ID, AWAY_ID, JSON.stringify(away), Date.now());
}

function readComingStarts(store: StoreDb, nowMs: number): Record<string, number> {
  const events = sqlAll<{ readonly key: string; readonly start_at: number }>(
    store.db,
    `SELECT ${EVENT_KEY_SQL} AS key, e.start_at FROM calendar_events e
     WHERE e.start_at BETWEEN ? AND ? AND e.is_cancelled = 0`,
    nowMs,
    nowMs + WATCHED_DAYS * DAY_MS,
  );
  return Object.fromEntries(events.map(({ key, start_at }) => [key, start_at]));
}

/** Queries currently moved events relative to the saved baseline, excluding local overrides. */
export function queryLiveMovedEvents(store: StoreDb, away: TimeAway): Array<FrozenMovedEvent> {
  return sqlAll<FrozenMovedEvent>(
    store.db,
    `SELECT e.id, e.account_id AS accountId, e.title, e.start_at AS startsAt
     FROM calendar_events e
     JOIN accounts a ON a.id = e.account_id AND a.enabled = 1
     JOIN json_each(?) AS earlier ON earlier.key = ${EVENT_KEY_SQL}
     WHERE e.start_at <> earlier.value AND e.is_cancelled = 0
       AND e.id NOT IN (SELECT event_id FROM local_calendar_overrides WHERE updated_at > ?)
     ORDER BY e.start_at LIMIT ?`,
    JSON.stringify(away.startsByEvent),
    away.fromMs,
    MAX_MOVED,
  );
}

/** The connection is gone. A time offline that was not looked at yet goes on. */
export function beginTimeAway(store: StoreDb, lastSyncedAt: number | undefined): void {
  const now = Date.now();
  const before = readTimeAway(store);
  if (before !== undefined && now - (before.backAtMs ?? now) < FORGET_AFTER_MS) {
    writeTimeAway(store, { ...before, backAtMs: undefined, movedEvents: undefined });
    return;
  }
  writeTimeAway(store, {
    fromMs: Math.min(lastSyncedAt ?? now, now),
    startsByEvent: readComingStarts(store, now),
  });
}

/** The connection is back. */
export function endTimeAway(store: StoreDb): void {
  const away = readTimeAway(store);
  if (away === undefined || away.backAtMs !== undefined) return;
  writeTimeAway(store, { ...away, backAtMs: Date.now() });
}

/** Freezes moved events once catch-up finishes so later moves do not enter this report. */
export function freezeTimeAwayEvents(store: StoreDb): void {
  const away = readTimeAway(store);
  if (away?.backAtMs === undefined || away.movedEvents !== undefined) return;
  writeTimeAway(store, { ...away, movedEvents: queryLiveMovedEvents(store, away) });
}

/** Records a user-initiated calendar edit so EventKit writeback is not reported as away news. */
export function noteOwnCalendarMove(store: StoreDb, eventId: string): void {
  const away = readTimeAway(store);
  if (away === undefined) return;
  const row = sqlGet<{ readonly key: string; readonly start_at: number }>(
    store.db,
    `SELECT ${EVENT_KEY_SQL} AS key, e.start_at FROM calendar_events e WHERE e.id = ?`,
    eventId,
  );
  if (row === undefined) return;
  const startsByEvent = { ...away.startsByEvent, [row.key]: row.start_at };
  const movedEvents = away.movedEvents?.filter((entry) => entry.id !== eventId);
  writeTimeAway(store, { ...away, startsByEvent, movedEvents });
}

/** What happened was looked at, so it is not shown again. Returns whether the report was cleared. */
export function forgetTimeAway(store: StoreDb, expectedBackAtMs?: number): boolean {
  const away = readTimeAway(store);
  if (away === undefined) return false;
  if (expectedBackAtMs !== undefined && away.backAtMs !== expectedBackAtMs) return false;
  store.transaction(() => {
    store.db
      .prepare(`DELETE FROM sync_cursors WHERE account_id = ? AND container_id = ?`)
      .run(NETWORK_ID, AWAY_ID);
    store.db
      .prepare(
        `UPDATE outbox SET payload_json = json_set(payload_json, '$.backOnlineDismissed', 1)
         WHERE state = 'staged_no_send' AND provider_ref = ?
           AND json_extract(payload_json, '$.backOnlineDismissed') IS NULL`,
      )
      .run(ANSWERED_MEANWHILE);
  });
  return true;
}
