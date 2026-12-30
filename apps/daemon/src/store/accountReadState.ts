import type { DatabaseSync } from "node:sqlite";

import type { AdapterFreshness } from "@airdust/contracts";

import { sqlGet } from "./queryRows.ts";
import { formatLocalIso } from "./ScopedItem.ts";

/** When an account was read, since Airdust started. */
export interface LastRead {
  /** When everything new there was last read. */
  readonly atMs: number | undefined;
  /** When it was last read at all, also where it does not say everything that is new. */
  readonly partlyAtMs?: number | undefined;
}

/** When an account was last read to the end, and what is in the way of reading it. */
export interface AccountReadState extends LastRead {
  readonly lastReadAt: string | undefined;
  readonly partlyReadAt: string | undefined;
  readonly freshness: AdapterFreshness;
}

/** Says how up to date an account is. */
export function describeReadState(
  db: DatabaseSync,
  accountId: string,
  lastRead: LastRead | undefined,
): AccountReadState {
  const account = sqlGet<{ readonly freshness: AdapterFreshness }>(
    db,
    `SELECT freshness FROM accounts WHERE id = ?`,
    accountId,
  );
  const { atMs, partlyAtMs } = lastRead ?? {};
  return {
    atMs,
    partlyAtMs,
    lastReadAt: atMs === undefined ? undefined : formatLocalIso(atMs),
    partlyReadAt: partlyAtMs === undefined ? undefined : formatLocalIso(partlyAtMs),
    freshness: account?.freshness ?? "live",
  };
}
