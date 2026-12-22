import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb, UpsertAccountInput } from "../store/StoreDb.ts";
import { syncChatAccount } from "./chatAccountSync.ts";
import type { ChatDriver } from "./chatDriver.ts";

/** A signed-in tenant or workspace and how to read it. */
export interface ChatAccountJob {
  readonly account: UpsertAccountInput;
  readonly driver: ChatDriver;
}

/** Totals over every signed-in account of one chat source. */
export interface ChatSourceSyncResult {
  readonly accountsSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
  readonly errors: ReadonlyArray<string>;
}

function isAccountEnabled(store: StoreDb, accountId: string): boolean {
  const row = sqlGet<{ readonly enabled: number }>(
    store.db,
    `SELECT enabled FROM accounts WHERE id = ?`,
    accountId,
  );
  return row?.enabled === 1;
}

/** Syncs every signed-in account of one chat source, so one failing account never stops the rest. */
export async function syncChatSource(
  store: StoreDb,
  jobs: ReadonlyArray<ChatAccountJob>,
): Promise<ChatSourceSyncResult> {
  const totals = { accountsSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  const errors: Array<string> = [];
  let changed = false;
  for (const { account, driver } of jobs) {
    store.upsertAccount(account);
    if (!isAccountEnabled(store, account.id)) continue;
    const result = await syncChatAccount(store, driver);
    const messages = [...result.warnings, ...(result.problem ? [result.problem.message] : [])];
    errors.push(...messages.map((message) => `${account.label}: ${message}`));
    changed ||= result.changed;
    totals.accountsSynced += result.problem === undefined ? 1 : 0;
    totals.channelsSynced += result.conversations;
    totals.messagesSynced += result.messages;
  }
  if (changed) store.bumpRevision();
  return { ...totals, errors };
}
