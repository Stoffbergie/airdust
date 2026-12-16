import type { GlobalSearchResponse, InboxItemView } from "@airdust/contracts";

import { queryInboxItems } from "./InboxQueries.ts";
import { sqlGet } from "./queryRows.ts";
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

/** Creates a fail-closed `ScopedDb` bound to an authorized subset of account IDs. */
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
  const allowedSet = new Set(grant.allowedAccountIds);
  const allowedPartitions = grant.allowedAccountIds
    .map((id) => {
      const seq = store.getAccountSeq(id);
      return seq === undefined ? undefined : { id, seq };
    })
    .filter((entry): entry is { readonly id: string; readonly seq: number } => entry !== undefined);

  return {
    connectionId: grant.connectionId,
    allowedAccountIds: [...grant.allowedAccountIds],
    groups: [...grant.groups],
    sendPolicy: grant.sendPolicy,
    authGeneration: grant.authGeneration,
    listInbox: () => {
      if (grant.allowedAccountIds.length === 0) {
        return [];
      }
      return queryInboxItems(store.db, { accountIds: grant.allowedAccountIds });
    },
    search: (query: string, limit?: number) => {
      if (allowedPartitions.length === 0) {
        return {
          query,
          durationMs: 0,
          sourceCount: 0,
          related: [],
          channels: [],
          attachments: [],
        };
      }
      return runScopedSearch(store.db, { query, allowedAccounts: allowedPartitions, limit });
    },
    resolveHandle: (handle: string) => {
      const row = sqlGet<{
        readonly kind: string;
        readonly account_id: string;
        readonly target_id: string;
      }>(store.db, `SELECT kind, account_id, target_id FROM handles WHERE handle = ?`, handle);
      if (row === undefined || !allowedSet.has(row.account_id)) {
        return undefined;
      }
      return { kind: row.kind, targetId: row.target_id };
    },
  };
}
