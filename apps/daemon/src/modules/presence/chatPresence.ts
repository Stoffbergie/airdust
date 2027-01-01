import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { ChatAppModule } from "../appModule.ts";
import { listChatApps } from "../appModules.ts";

function hasConnectedAccount(store: StoreDb, source: ChatSourceId): boolean {
  const row = sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts WHERE source = ? AND id NOT LIKE '%:detected' LIMIT 1`,
    source,
  );
  return row !== undefined;
}

function hasAccount(store: StoreDb, accountId: string): boolean {
  return sqlGet(store.db, `SELECT 1 FROM accounts WHERE id = ?`, accountId) !== undefined;
}

/** Drops the "found on this Mac" row of a source once a real account took its place. */
export function removeDetectedChatAccount(store: StoreDb, source: ChatSourceId): void {
  const sql = `SELECT id FROM accounts WHERE source = ? AND id LIKE '%:detected'`;
  const offered = sqlAll<{ readonly id: string }>(store.db, sql, source);
  for (const { id } of offered) store.removeEmptyAccount(id);
}

function offerWhenFound(store: StoreDb, { id, signIn }: ChatAppModule): void {
  if (hasConnectedAccount(store, id)) return removeDetectedChatAccount(store, id);
  const found = signIn.findOnThisMac();
  if (signIn.withdrawnOfferId !== undefined) {
    if ((found !== undefined) === hasAccount(store, signIn.withdrawnOfferId)) return;
    store.bumpRevision();
    if (found === undefined) return removeDetectedChatAccount(store, id);
  }
  if (found === undefined) return;
  store.upsertAccount({
    id: found.accountId,
    source: id,
    displayName: found.displayName,
    label: CHAT_SOURCE_NAMES[id],
    address: found.address,
    isPersonal: found.isPersonal,
    freshness: "unavailable",
    enabled: true,
  });
}

/** Offers each chat app that is here while nothing of it is connected yet. */
export function syncChatPresence(store: StoreDb): void {
  for (const app of listChatApps()) offerWhenFound(store, app);
}
