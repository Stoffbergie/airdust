import { toPartitionTableName } from "@airdust/shared/accounts/accountKey";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { resetLastInsertRowid } from "../../../store/StoreFtsHelpers.ts";

/**
 * Removes the search words of messages an account does not have. Airdust up to 0.2.2 left those
 * behind when Apple Mail had rebuilt its index.
 */
export function removeStraySearchEntries(store: StoreDb): void {
  for (const { seq } of sqlAll<{ readonly seq: number }>(
    store.db,
    `SELECT seq FROM accounts WHERE source = 'mail'`,
  )) {
    for (const kind of ["body", "head"] as const) {
      store.db.exec(
        `DELETE FROM ${toPartitionTableName(kind, seq)} WHERE rowid NOT IN (
           SELECT i.rowid FROM items i JOIN accounts a ON a.id = i.account_id
           WHERE a.seq = ${String(seq)})`,
      );
    }
  }
  resetLastInsertRowid(store.db);
}
