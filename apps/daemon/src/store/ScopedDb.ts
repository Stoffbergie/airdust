import type { GlobalSearchResponse, InboxItemView } from "@airdust/contracts";

import { queryInboxItems } from "./InboxQueries.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { runScopedSearch } from "./SearchEngine.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Fail-closed, account-scoped database facade exposed to `localAccess` handlers. */
export interface ScopedDb {
  readonly connectionId: string;
  readonly allowedAccountIds: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<string>;
  readonly sendPolicy: string;
  readonly authGeneration: number;
  listInbox(): ReadonlyArray<InboxItemView>;
  search(query: string, limit?: number): GlobalSearchResponse;
  resolveHandle(handle: string): { readonly kind: string; readonly targetId: string } | undefined;
}

function activeEnabledAccountIds(
  store: StoreDb,
  granted: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (granted.length === 0) {
    return [];
  }
  const enabledRows = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts WHERE enabled = 1`,
  );
  const enabledSet = new Set(enabledRows.map((row) => row.id));
  return granted.filter((id) => enabledSet.has(id));
}

/** Creates a fail-closed `ScopedDb` bound to currently enabled accounts inside an authorized grant. */
export function createScopedDb(
  store: StoreDb,
  grant: {
    readonly connectionId: string;
    readonly allowedAccountIds: ReadonlyArray<string>;
    readonly groups: ReadonlyArray<string>;
    readonly sendPolicy: string;
    readonly authGeneration: number;
  },
): ScopedDb {
  return {
    connectionId: grant.connectionId,
    allowedAccountIds: [...grant.allowedAccountIds],
    groups: [...grant.groups],
    sendPolicy: grant.sendPolicy,
    authGeneration: grant.authGeneration,
    listInbox: () => {
      const activeIds = activeEnabledAccountIds(store, grant.allowedAccountIds);
      if (activeIds.length === 0) {
        return [];
      }
      return queryInboxItems(store.db, { accountIds: activeIds });
    },
    search: (query: string, limit?: number) => {
      const activeIds = activeEnabledAccountIds(store, grant.allowedAccountIds);
      const activePartitions = activeIds
        .map((id) => {
          const seq = store.getAccountSeq(id);
          return seq === undefined ? undefined : { id, seq };
        })
        .filter(
          (entry): entry is { readonly id: string; readonly seq: number } => entry !== undefined,
        );
      if (activePartitions.length === 0) {
        return {
          query,
          durationMs: 0,
          sourceCount: 0,
          related: [],
          channels: [],
          attachments: [],
        };
      }
      return runScopedSearch(store.db, { query, allowedAccounts: activePartitions, limit });
    },
    resolveHandle: (handle: string) => {
      const activeSet = new Set(activeEnabledAccountIds(store, grant.allowedAccountIds));
      const row = sqlGet<{
        readonly kind: string;
        readonly account_id: string;
        readonly target_id: string;
      }>(store.db, `SELECT kind, account_id, target_id FROM handles WHERE handle = ?`, handle);
      if (row === undefined || !activeSet.has(row.account_id)) {
        return undefined;
      }
      return { kind: row.kind, targetId: row.target_id };
    },
  };
}
