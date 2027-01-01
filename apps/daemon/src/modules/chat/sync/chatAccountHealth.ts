// @effect-diagnostics globalDate:off
import type { AdapterFreshness, ChatSourceId } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ChatProblemKind } from "./chatProblem.ts";
import { isChatAccountPaused } from "./chatReach.ts";

/** A short network drop is not worth telling anyone about. */
const UNREACHABLE_GRACE_MS = 60_000;

const unreachableSinceMs = new Map<string, number>();

function resolveFreshness(
  accountId: string,
  problem: ChatProblemKind | undefined,
): AdapterFreshness | undefined {
  if (problem !== "unreachable") unreachableSinceMs.delete(accountId);
  switch (problem) {
    case undefined:
      return "live";
    case "signed_out":
      return "reconnect_required";
    case "denied":
      return "permission_required";
    case "refused":
      return "degraded";
    case "rate_limited":
      return undefined;
    case "unreachable": {
      const sinceMs = unreachableSinceMs.get(accountId) ?? Date.now();
      unreachableSinceMs.set(accountId, sinceMs);
      return Date.now() - sinceMs >= UNREACHABLE_GRACE_MS ? "stale" : undefined;
    }
  }
}

/** Says that an account could not be read to the end the first time, so nobody waits for it. */
function giveUpWaiting(store: StoreDb, accountId: string): boolean {
  const updated = store.db
    .prepare(`UPDATE accounts SET freshness = 'stale' WHERE id = ? AND freshness = 'unavailable'`)
    .run(accountId);
  return Number(updated.changes) > 0;
}

/** Records whether a tenant or workspace is still being read, and returns whether that changed. */
export function recordChatAccountHealth(
  store: StoreDb,
  accountId: string,
  problem: ChatProblemKind | undefined,
): boolean {
  const freshness = resolveFreshness(accountId, problem);
  if (freshness === undefined) return giveUpWaiting(store, accountId);
  const updated = store.db
    .prepare(`UPDATE accounts SET freshness = ? WHERE id = ? AND freshness <> ?`)
    .run(freshness, accountId, freshness);
  return Number(updated.changes) > 0;
}

/** Takes back that a sign-in does not work once its account answered, while the rest is read. */
export function recordChatAccountAnswered(store: StoreDb, accountId: string): void {
  store.db.prepare(`UPDATE accounts SET freshness = 'unavailable' WHERE id = ?`).run(accountId);
}

/** Takes back that accounts need a sign-in, as soon as there is one and before they were read. */
export function recordSignInsFound(store: StoreDb, accountIds: ReadonlyArray<string>): void {
  const update = store.db.prepare(
    `UPDATE accounts SET freshness = 'unavailable'
     WHERE id = ? AND freshness IN ('reconnect_required', 'permission_required')`,
  );
  for (const accountId of accountIds) update.run(accountId);
}

/** Lists the tenants or workspaces that were connected before and are still turned on. */
export function listConnectedChatAccountIds(
  store: StoreDb,
  source: ChatSourceId,
): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts WHERE source = ? AND enabled = 1 AND id NOT LIKE '%:detected'`,
    source,
  ).map((row) => row.id);
}

/**
 * Whether an account that worked before cannot be reached now, which can be over any moment. One
 * that asked for a pause is left alone anyway.
 */
export function hasUnreachableChatAccount(store: StoreDb): boolean {
  const stale = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts
     WHERE source IN ('teams', 'slack') AND enabled = 1 AND freshness = 'stale'`,
  );
  return stale.some(({ id }) => !isChatAccountPaused(id));
}

/** Records why connected tenants or workspaces have no usable sign-in on this Mac. */
export function recordMissingChatSessions(
  store: StoreDb,
  source: ChatSourceId,
  missing: {
    readonly signedInIds: ReadonlyArray<string>;
    readonly findProblem: (accountId: string) => ChatProblemKind;
  },
): boolean {
  const changed = listConnectedChatAccountIds(store, source)
    .filter((accountId) => !missing.signedInIds.includes(accountId))
    .map((accountId) => recordChatAccountHealth(store, accountId, missing.findProblem(accountId)));
  return changed.includes(true);
}
