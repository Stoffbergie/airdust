// @effect-diagnostics globalDate:off
import type { FailedReminderRemoval } from "@airdust/contracts";

import { releaseDeletedReminder } from "../../store/noteTasks.ts";
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { forgetReminderExtras } from "../../store/ReminderExtras.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ReminddRecord, RemindersReadout } from "./reminddReader.ts";

/** How long Apple Reminders gets to drop a deleted reminder before Airdust shows it again. */
const REMOVAL_SETTLE_MS = 60_000;

/** A reminder that is hidden already and is deleted from Apple Reminders at `removeAt`. */
export interface ReminderRemoval {
  readonly reminderId: string;
  readonly title: string;
  readonly removeAt: number;
  /** The reminder as it was, to show it again when Apple Reminders cannot be read. */
  readonly copy: ReminddRecord;
}

type RemovalRow = Omit<ReminderRemoval, "copy"> & { readonly copyJson: string };

const REMOVAL_COLUMNS = `reminder_id AS reminderId, title, remove_at AS removeAt, copy_json AS copyJson`;

function toRemoval(row: RemovalRow | undefined): ReminderRemoval | undefined {
  if (row === undefined) return undefined;
  const { copyJson, ...removal } = row;
  return { ...removal, copy: JSON.parse(copyJson) as ReminddRecord };
}

export function addReminderRemoval(store: StoreDb, removal: ReminderRemoval): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO reminder_removals(reminder_id, title, copy_json, remove_at, state)
       VALUES (?, ?, ?, ?, 'waiting')`,
    )
    .run(removal.reminderId, removal.title, JSON.stringify(removal.copy), removal.removeAt);
}

/** Takes back a removal that has not started. Returns nothing when there is none, or it is too late. */
export function cancelReminderRemoval(
  store: StoreDb,
  reminderId: string,
): ReminderRemoval | undefined {
  return toRemoval(
    sqlGet<RemovalRow>(
      store.db,
      `DELETE FROM reminder_removals WHERE reminder_id = ? AND state = 'waiting'
       RETURNING ${REMOVAL_COLUMNS}`,
      reminderId,
    ),
  );
}

/** Whether the person deleted this reminder, which Apple Reminders may still have. */
export function isReminderRemoved(store: StoreDb, reminderId: string): boolean {
  const removal = sqlGet(
    store.db,
    `SELECT 1 FROM reminder_removals WHERE reminder_id = ? AND state <> 'failed'`,
    reminderId,
  );
  return removal !== undefined;
}

/** When the next removal is due. */
export function nextReminderRemovalAt(store: StoreDb): number | undefined {
  return sqlGet<{ readonly removeAt: number }>(
    store.db,
    `SELECT remove_at AS removeAt FROM reminder_removals
     WHERE state = 'waiting' ORDER BY remove_at LIMIT 1`,
  )?.removeAt;
}

/** Takes the next due removal, so that undo can no longer promise to bring the reminder back. */
export function claimDueReminderRemoval(
  store: StoreDb,
  nowMs: number,
): ReminderRemoval | undefined {
  const row = sqlGet<RemovalRow>(
    store.db,
    `UPDATE reminder_removals SET state = 'removing'
     WHERE reminder_id = (SELECT reminder_id FROM reminder_removals
       WHERE state = 'waiting' AND remove_at <= ? ORDER BY remove_at LIMIT 1)
     RETURNING ${REMOVAL_COLUMNS}`,
    nowMs,
  );
  return toRemoval(row);
}

/** Lets removals that were cut off when Airdust stopped be tried again. */
export function releaseReminderRemovals(store: StoreDb): void {
  store.db.exec(`UPDATE reminder_removals SET state = 'waiting' WHERE state = 'removing'`);
}

export function markReminderRemoved(store: StoreDb, reminderId: string): void {
  store.db
    .prepare(`UPDATE reminder_removals SET state = 'removed', removed_at = ? WHERE reminder_id = ?`)
    .run(Date.now(), reminderId);
}

/** Gives up on a removal, and keeps the reason until the person has been told. */
export function failReminderRemoval(store: StoreDb, reminderId: string, reason: string): void {
  store.db
    .prepare(`UPDATE reminder_removals SET state = 'failed', failure = ? WHERE reminder_id = ?`)
    .run(reason, reminderId);
}

/** Hands over the failed removals the person has not been told about, each of them once. */
export function takeFailedReminderRemovals(store: StoreDb): Array<FailedReminderRemoval> {
  return sqlAll<FailedReminderRemoval>(
    store.db,
    `DELETE FROM reminder_removals WHERE state = 'failed' RETURNING title, failure AS reason`,
  );
}

/** Lists the reminders to leave out, and settles removals that Apple Reminders carried out or not. */
export function loadRemovedReminderIds(
  store: StoreDb,
  readout: RemindersReadout,
): ReadonlySet<string> {
  const rows = sqlAll<{ readonly id: string; readonly removedAt: number | null }>(
    store.db,
    `SELECT reminder_id AS id, removed_at AS removedAt FROM reminder_removals
     WHERE state <> 'failed'`,
  );
  if (rows.length === 0) return new Set();
  const presentIds = new Set(readout.reminders.map((reminder) => reminder.id));
  const settledBefore = Date.now() - REMOVAL_SETTLE_MS;
  const hiddenIds = new Set<string>();
  for (const { id, removedAt } of rows) {
    const isPresent = presentIds.has(id);
    const isGone = !isPresent && readout.readError === undefined;
    if (removedAt !== null && isGone) {
      store.db.prepare(`DELETE FROM reminder_removals WHERE reminder_id = ?`).run(id);
      releaseDeletedReminder(store, id, Date.now());
      forgetReminderExtras(store, id);
    } else if (removedAt !== null && isPresent && removedAt < settledBefore) {
      failReminderRemoval(store, id, "Apple Reminders kept it");
    } else {
      hiddenIds.add(id);
    }
  }
  return hiddenIds;
}
