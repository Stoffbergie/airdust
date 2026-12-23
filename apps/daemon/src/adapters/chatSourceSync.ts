import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb, UpsertAccountInput } from "../store/StoreDb.ts";
import { recordChatAccountHealth, recordMissingChatSessions } from "./chatAccountHealth.ts";
import { type ChatAccountSyncResult, syncChatAccount } from "./chatAccountSync.ts";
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

function readAccountRow(store: StoreDb, accountId: string) {
  return sqlGet<{ readonly enabled: number; readonly freshness: string }>(
    store.db,
    `SELECT enabled, freshness FROM accounts WHERE id = ?`,
    accountId,
  );
}

/** Adds or refreshes the signed-in accounts, and leaves each turned on or off as it was. */
function storeSignedInAccounts(store: StoreDb, { source, jobs }: ChatSourceJobs): void {
  for (const { account } of jobs) {
    const freshness = readAccountRow(store, account.id)?.freshness ?? "live";
    store.upsertAccount({ ...account, freshness });
  }
  if (jobs.length > 0) removeDetectedChatAccount(store, source);
}

async function syncJob(
  store: StoreDb,
  { account, driver, onSignedOut }: ChatAccountJob,
  onStored: () => void,
): Promise<ChatAccountSyncResult> {
  const isStillOn = () => readAccountRow(store, account.id)?.enabled !== 0;
  const result = await syncChatAccount(store, driver, { isStillOn });
  if (!isStillOn()) return result;
  const healthChanged = recordChatAccountHealth(store, account.id, result.problem?.kind);
  if (result.problem?.kind === "signed_out") onSignedOut?.();
  if (result.changed || healthChanged) onStored();
  return result;
}

/**
 * Syncs the signed-in accounts of one chat source side by side, so a slow or failing one never
 * holds up the rest. Each account shows as soon as it is done.
 */
export async function syncChatSource(
  store: StoreDb,
  sourceJobs: ChatSourceJobs,
  onChanged?: () => void,
): Promise<ChatSourceSyncResult> {
  const showStored = () => {
    store.bumpRevision();
    onChanged?.();
  };
  const { source, jobs, missingProblem } = sourceJobs;
  const signedInIds = jobs.map((job) => job.account.id);
  storeSignedInAccounts(store, sourceJobs);
  const enabledJobs = jobs.filter(
    ({ account }) => readAccountRow(store, account.id)?.enabled !== 0,
  );
  if (recordMissingChatSessions(store, source, { signedInIds, problem: missingProblem })) {
    showStored();
  }
  const results = await Promise.all(enabledJobs.map((job) => syncJob(store, job, showStored)));
  return {
    accountsSynced: results.filter((result) => result.problem === undefined).length,
    channelsSynced: results.reduce((total, result) => total + result.conversations, 0),
    messagesSynced: results.reduce((total, result) => total + result.messages, 0),
    errors: results.flatMap((result, index) =>
      [...result.warnings, ...(result.problem ? [result.problem.message] : [])].map(
        (message) => `${enabledJobs[index]?.account.label ?? source}: ${message}`,
      ),
    ),
  };
}
