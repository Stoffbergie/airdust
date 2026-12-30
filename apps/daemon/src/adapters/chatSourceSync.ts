import type { ChatSourceId } from "@airdust/contracts";

import { beginFirstChatRead, endFirstChatRead, isFirstChatRead } from "../store/firstChatReads.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb, UpsertAccountInput } from "../store/StoreDb.ts";
import {
  recordChatAccountAnswered,
  recordChatAccountHealth,
  recordMissingChatSessions,
} from "./chatAccountHealth.ts";
import { syncChatAccount } from "./chatAccountSync.ts";
import type { ChatDriver } from "./chatDriver.ts";
import { sendOwedReads } from "./chatOwedReads.ts";
import { removeDetectedChatAccount } from "./chatPresence.ts";
import type { ChatProblemKind } from "./chatProblem.ts";
import {
  areChatRequestsPaused,
  keepChatReach,
  noteChatProblem,
  noteChatReach,
  noteChatRead,
} from "./chatReach.ts";
import { ensureOwnEmoji } from "./ownEmoji.ts";
import { isTeamsRenewalExpected, isTeamsSignInComing } from "./teams/teamsSignInRenewal.ts";

/** A signed-in tenant or workspace and how to read it. */
export interface ChatAccountJob {
  readonly account: Omit<UpsertAccountInput, "freshness">;
  readonly driver: ChatDriver;
  readonly onSignedOut?: (() => void) | undefined;
}

/** Every signed-in account of one chat source, and why any other connected account is missing. */
export interface ChatSourceJobs {
  readonly source: ChatSourceId;
  readonly jobs: ReadonlyArray<ChatAccountJob>;
  readonly missingProblem: ChatProblemKind;
  /** No connection could be made to find out which accounts are signed in. */
  readonly isSilent?: boolean | undefined;
}

/** States of an account that was never read, or whose sign-in did not work until now. */
const AWAITING_ANSWER = new Set(["unavailable", "reconnect_required", "permission_required"]);

function readAccountRow(store: StoreDb, accountId: string) {
  return sqlGet<{
    readonly enabled: number;
    readonly freshness: string;
    readonly meta_json: string;
  }>(store.db, `SELECT enabled, freshness, meta_json FROM accounts WHERE id = ?`, accountId);
}

/** Whether an account is turned on, or was not stored yet. */
export function isChatAccountOn(store: StoreDb, accountId: string): boolean {
  return readAccountRow(store, accountId)?.enabled !== 0;
}

/** Lists the signed-in accounts that are turned on. */
export function listEnabledJobs(
  store: StoreDb,
  { jobs }: ChatSourceJobs,
): ReadonlyArray<ChatAccountJob> {
  return jobs.filter(({ account }) => isChatAccountOn(store, account.id));
}

/**
 * Adds or refreshes the signed-in accounts. A new one is "unavailable" until it was read once, and
 * stays off when another one was asked for. Returns whether one of them changed, or another
 * connected account turned out to have no sign-in.
 */
export function storeSignedInAccounts(
  store: StoreDb,
  sourceJobs: ChatSourceJobs,
  wantedAccountId?: string,
): boolean {
  const { source, jobs, missingProblem } = sourceJobs;
  let hasChanged = false;
  for (const { account } of jobs) {
    const row = readAccountRow(store, account.id);
    if (row !== undefined && row.meta_json !== account.metaJson) hasChanged = true;
    const isWanted = wantedAccountId === undefined || wantedAccountId === account.id;
    const enabled = account.enabled && (row !== undefined || isWanted);
    store.upsertAccount({ ...account, enabled, freshness: row?.freshness ?? "unavailable" });
  }
  if (jobs.length > 0) removeDetectedChatAccount(store, source);
  const signedInIds = jobs.map((job) => job.account.id);
  const findProblem = (accountId: string) =>
    isTeamsRenewalExpected(accountId) ? "unreachable" : missingProblem;
  return recordMissingChatSessions(store, source, { signedInIds, findProblem }) || hasChanged;
}

async function finishHealthyChatSync(
  store: StoreDb,
  { account, driver }: Pick<ChatAccountJob, "account" | "driver">,
  isStillOn: () => boolean,
  onStored: () => void,
): Promise<void> {
  endFirstChatRead(account.id);
  await sendOwedReads(store, account.id, onStored).catch((err: unknown) =>
    noteChatProblem(account.id, err),
  );
  if (isStillOn() && (await ensureOwnEmoji(store, driver))) onStored();
  if (isStillOn() && (await driver.improveOlderMessages?.()) === true) onStored();
}

/** Records how reading an account went. A sign-in that ended meanwhile may still be renewed. */
function recordProblem(store: StoreDb, accountId: string, problem?: ChatProblemKind): boolean {
  const isRenewalComing = problem === "signed_out" && isTeamsSignInComing(accountId);
  return recordChatAccountHealth(store, accountId, isRenewalComing ? "unreachable" : problem);
}

async function syncJob(
  store: StoreDb,
  { account, driver, onSignedOut }: ChatAccountJob,
  onStored: () => void,
): Promise<void> {
  const freshness = readAccountRow(store, account.id)?.freshness ?? "";
  if (freshness === "unavailable") beginFirstChatRead(account.id);
  const isAnswerAwaited = AWAITING_ANSWER.has(freshness) || isFirstChatRead(account.id);
  const isStillOn = () => isChatAccountOn(store, account.id) && !areChatRequestsPaused(account.id);
  const showProgress = () => {
    if (freshness !== "stale") recordChatAccountAnswered(store, account.id);
    onStored();
  };
  const { changed, problem, isComplete } = await syncChatAccount(store, driver, {
    isStillOn,
    onStored: isAnswerAwaited ? showProgress : undefined,
    onNewestStored: onStored,
  });
  if (!isStillOn()) {
    if (changed) onStored();
    return;
  }
  const healthChanged = recordProblem(store, account.id, problem);
  if (problem === "signed_out") onSignedOut?.();
  if (changed || healthChanged) onStored();
  if (problem === undefined) {
    if (isComplete === true) noteChatRead(account.id);
    await finishHealthyChatSync(store, { account, driver }, isStillOn, onStored);
  }
}

const runningReads = new Map<string, Promise<void>>();

/** Reads an account once nothing else reads it, so two never download the same messages. */
function readAfterRunning(
  store: StoreDb,
  job: ChatAccountJob,
  onStored: () => void,
): Promise<void> {
  const { id } = job.account;
  const read = (runningReads.get(id) ?? Promise.resolve()).then(async () => {
    if (isChatAccountOn(store, id)) await syncJob(store, job, onStored);
  });
  const finished = read
    .catch(() => undefined)
    .then(() => {
      if (runningReads.get(id) === finished) runningReads.delete(id);
    });
  runningReads.set(id, finished);
  return read;
}

const showStoredIn = (store: StoreDb, onChanged?: () => void) => () => {
  store.bumpRevision();
  onChanged?.();
};

/** Reads the accounts that were read well before and are not being read now. */
export async function lookForChatNews(
  store: StoreDb,
  sourceJobs: ChatSourceJobs,
  onChanged: () => void,
): Promise<void> {
  const isIdle = ({ account }: ChatAccountJob) =>
    !runningReads.has(account.id) && readAccountRow(store, account.id)?.freshness === "live";
  const showStored = showStoredIn(store, onChanged);
  const jobs = listEnabledJobs(store, sourceJobs).filter(isIdle);
  await Promise.all(jobs.map((job) => readAfterRunning(store, job, showStored)));
}

/**
 * Syncs the signed-in accounts of one chat source side by side, so a slow or failing one never
 * holds up the rest. Each account shows as soon as it is done, and a new one fills in as it is
 * read.
 */
export async function syncChatSource(
  store: StoreDb,
  sourceJobs: ChatSourceJobs,
  onChanged?: () => void,
): Promise<void> {
  const showStored = showStoredIn(store, onChanged);
  if (storeSignedInAccounts(store, sourceJobs)) showStored();
  const enabledJobs = listEnabledJobs(store, sourceJobs);
  keepChatReach(
    sourceJobs.source,
    enabledJobs.map((job) => job.account.id),
  );
  const { source, jobs, isSilent } = sourceJobs;
  if (jobs.length === 0 && isSilent === true) noteChatReach(`${source}:`, false);
  await Promise.all(enabledJobs.map((job) => readAfterRunning(store, job, showStored)));
}
