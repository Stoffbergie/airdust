// @effect-diagnostics globalDate:off
import type { InboxBefore } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

/** Reads how an item is now, for when a move of it is undone. */
export function readInboxBefore(store: StoreDb, id: string): InboxBefore | undefined {
  const row = sqlGet<{
    readonly state: InboxBefore["state"];
    readonly arrived_at: number;
    readonly unread: number;
    readonly snoozed_until: number | null;
    readonly snooze_label: string | null;
    readonly woke_at: number | null;
    readonly seen_arrived_at: number | null;
    readonly is_flag_kept: number | null;
    readonly settled_at: number | null;
  }>(
    store.db,
    `SELECT i.state, i.arrived_at, i.unread, t.snoozed_until, t.snooze_label, t.woke_at,
       t.seen_arrived_at, t.is_flag_kept, t.settled_at
     FROM inbox_items i LEFT JOIN local_triage_intent t ON t.inbox_id = i.id WHERE i.id = ?`,
    id,
  );
  if (row === undefined) return undefined;
  const isSnoozed = row.state === "snoozed";
  return {
    id,
    state: row.state,
    arrivedAt: row.arrived_at,
    unread: row.unread === 1,
    snoozedUntil: isSnoozed ? (row.snoozed_until ?? undefined) : undefined,
    snoozeLabel: isSnoozed ? (row.snooze_label ?? undefined) : undefined,
    wokeAt: row.woke_at ?? undefined,
    seenArrivedAt: row.seen_arrived_at ?? undefined,
    isFlagKept: row.is_flag_kept === 1,
    settledAt: row.settled_at ?? undefined,
  };
}

/** Puts an item where it was, with its time, so that it also gets its old place in the list. */
export function restoreInboxPlace(store: StoreDb, before: InboxBefore): void {
  store.db
    .prepare(
      `UPDATE local_triage_intent SET state = ?, snoozed_until = ?, snooze_label = ?, woke_at = ?,
         seen_arrived_at = ?, is_flag_kept = ?, settled_at = ?, updated_at = ?
       WHERE inbox_id = ?`,
    )
    .run(
      before.state,
      before.snoozedUntil ?? null,
      before.snoozeLabel ?? null,
      before.wokeAt ?? null,
      before.seenArrivedAt ?? null,
      before.isFlagKept ? 1 : 0,
      before.settledAt ?? null,
      Date.now(),
      before.id,
    );
  store.db
    .prepare(`UPDATE inbox_items SET state = ?, rev = rev + 1 WHERE id = ?`)
    .run(before.state, before.id);
  store.bumpRevision();
}
