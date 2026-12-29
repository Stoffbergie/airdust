import type { DatabaseSync } from "node:sqlite";

import type { AdapterFreshness } from "@airdust/contracts";

import { sqlGet } from "./queryRows.ts";
import { formatLocalIso } from "./ScopedItem.ts";

/** When an account was last read to the end, and what is in the way of reading it. */
export interface AccountReadState {
  readonly atMs: number | undefined;
  readonly lastReadAt: string | undefined;
  readonly freshness: AdapterFreshness;
}

/** Says how up to date an account is. */
export function describeReadState(
  db: DatabaseSync,
  accountId: string,
  atMs: number | undefined,
): AccountReadState {
  const account = sqlGet<{ readonly freshness: AdapterFreshness }>(
    db,
    `SELECT freshness FROM accounts WHERE id = ?`,
    accountId,
  );
  return {
    atMs,
    lastReadAt: atMs === undefined ? undefined : formatLocalIso(atMs),
    freshness: account?.freshness ?? "live",
  };
}
