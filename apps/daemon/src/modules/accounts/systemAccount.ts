import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";

/** Adds the account that stands for Apple Notes or Apple Reminders, unless it is there. */
export function ensureSystemAccount(
  store: StoreDb,
  accountId: string,
  source: "notes" | "reminders",
  displayName: string,
): void {
  if (store.getAccountSeq(accountId) !== undefined) {
    return;
  }
  store.upsertAccount({
    id: accountId,
    source,
    displayName,
    label: source === "notes" ? "Notes" : "Reminders",
    address: `iCloud ${source === "notes" ? "Notes" : "Reminders"}`,
    isPersonal: false,
    freshness: "live",
    enabled: true,
  });
}

export function isSystemAccountOff(store: StoreDb, accountId: string): boolean {
  return (
    sqlGet<{ readonly enabled: number }>(
      store.db,
      `SELECT enabled FROM accounts WHERE id = ?`,
      accountId,
    )?.enabled === 0
  );
}
