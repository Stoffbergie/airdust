// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

const SETTING_ID = "notifications";

/** An inbox item that macOS shows a notification of. */
export interface ShownNote {
  readonly id: string;
  readonly postedAtMs: number;
  /** One that came back read from a snooze stays until it is opened or put away. */
  readonly wasUnread: boolean;
  /** Part of the one line for many at once, and not shown by itself. */
  readonly isGrouped: boolean;
}

/** What was notified, kept across restarts so that nothing notifies twice. */
export interface NotificationState {
  readonly isOn: boolean;
  /** Nothing from before they were turned on notifies. */
  readonly sinceMs: number;
  /** When each recent item last came in that was looked at, notified or not. */
  readonly seen: Readonly<Record<string, number>>;
  readonly shown: ReadonlyArray<ShownNote>;
  /** Invites are dated by their event, so a new one is one that is not here. Not set at first. */
  readonly knownInvites?: ReadonlyArray<string> | undefined;
}

const OFF: NotificationState = { isOn: false, sinceMs: 0, seen: {}, shown: [] };

/** Reads what was kept under a name for the next start. */
export function loadKept<Kept>(store: StoreDb, id: string, fallback: Kept): Kept {
  const row = sqlGet<{ readonly config_json: string }>(
    store.db,
    `SELECT config_json FROM source_settings WHERE id = ?`,
    id,
  );
  return parseJsonSafe<Kept>(row?.config_json, fallback);
}

export function saveKept(store: StoreDb, id: string, kept: object): void {
  store.db
    .prepare(
      `INSERT INTO source_settings(id, config_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json,
         updated_at = excluded.updated_at`,
    )
    .run(id, JSON.stringify(kept), Date.now());
}

export function loadNotificationState(store: StoreDb): NotificationState {
  return loadKept(store, SETTING_ID, OFF);
}

export function saveNotificationState(store: StoreDb, state: NotificationState): void {
  saveKept(store, SETTING_ID, state);
}
