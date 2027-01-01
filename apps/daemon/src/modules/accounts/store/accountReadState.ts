import type { DatabaseSync } from "node:sqlite";

import type { AdapterFreshness } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import { formatLocalIso } from "../../agents/scoped/ScopedItem.ts";

/** The last time an account was read since Airdust started. */
export interface LastRead {
  readonly atMs: number;
  /** Whether that was everything new, which some accounts do not tell. */
  readonly isWhole: boolean;
}

/** When an account was last read, and what is in the way of reading it. */
export interface AccountReadState {
  readonly lastRead: LastRead | undefined;
  readonly lastReadAt: string | undefined;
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
  return {
    lastRead,
    lastReadAt: lastRead && formatLocalIso(lastRead.atMs),
    freshness: account?.freshness ?? "live",
  };
}
