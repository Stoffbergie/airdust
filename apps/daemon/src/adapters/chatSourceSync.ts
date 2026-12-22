import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb, UpsertAccountInput } from "../store/StoreDb.ts";
import { recordChatAccountHealth, recordMissingChatSessions } from "./chatAccountHealth.ts";
import { syncChatAccount } from "./chatAccountSync.ts";
import type { ChatDriver } from "./chatDriver.ts";
import { removeDetectedChatAccount } from "./chatPresence.ts";
import type { ChatProblemKind } from "./chatProblem.ts";

/** A signed-in tenant or workspace and how to read it. */
export interface ChatAccountJob {
  readonly account: Omit<UpsertAccountInput, "freshness">;
  readonly driver: ChatDriver;
  readonly onSignedOut?: (() => void) | undefined;
}

/** Every signed-in account of one chat source, and why any other connected account is missing. */
export interface ChatSourceJobs {
  readonly source: "teams" | "slack";
  readonly jobs: ReadonlyArray<ChatAccountJob>;
  readonly missingProblem: ChatProblemKind;
}

/** Totals over every signed-in account of one chat source. */
export interface ChatSourceSyncResult {
  readonly accountsSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
  readonly errors: ReadonlyArray<string>;
}

/** Adds or refreshes the account row, and returns whether the person left it turned on. */
function storeSignedInAccount(store: StoreDb, account: ChatAccountJob["account"]): boolean {
  const known = sqlGet<{ readonly enabled: number; readonly freshness: string }>(
    store.db,
    `SELECT enabled, freshness FROM accounts WHERE id = ?`,
    account.id,
  );
  store.upsertAccount({ ...account, freshness: known?.freshness ?? "live" });
  return known?.enabled !== 0;
}

/** Syncs every signed-in account of one chat source, so one failing account never stops the rest. */
export async function syncChatSource(
  store: StoreDb,
  { source, jobs, missingProblem }: ChatSourceJobs,
): Promise<ChatSourceSyncResult> {
  const totals = { accountsSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  const errors: Array<string> = [];
  const signedInIds = jobs.map((job) => job.account.id);
  let changed = recordMissingChatSessions(store, source, { signedInIds, problem: missingProblem });
  for (const { account, driver, onSignedOut } of jobs) {
    if (!storeSignedInAccount(store, account)) continue;
    const result = await syncChatAccount(store, driver);
    const messages = [...result.warnings, ...(result.problem ? [result.problem.message] : [])];
    errors.push(...messages.map((message) => `${account.label}: ${message}`));
    const healthChanged = recordChatAccountHealth(store, account.id, result.problem?.kind);
    if (result.problem?.kind === "signed_out") onSignedOut?.();
    changed ||= result.changed || healthChanged;
    totals.accountsSynced += result.problem === undefined ? 1 : 0;
    totals.channelsSynced += result.conversations;
    totals.messagesSynced += result.messages;
  }
  if (jobs.length > 0) removeDetectedChatAccount(store, source);
  if (changed) store.bumpRevision();
  return { ...totals, errors };
}
