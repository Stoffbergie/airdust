// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import type { StoreDb } from "../../store/StoreDb.ts";
import { listConnectedChatAccountIds } from "../chatAccountHealth.ts";
import { doesNetworkAnswer } from "../networkLink.ts";
import { findTeamsRun, isSomeoneAtMac, openTeamsHidden, quitHiddenTeams } from "./teamsApp.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";
import { getUnlockedTeamsAuthToken, isTeamsSessionUnlocked } from "./tokenStore.ts";

/** Microsoft's sign-in library hands out the old sign-in until five minutes before its end. */
const RENEW_BEFORE_END_MS = 4 * 60_000;
const LOOK_EVERY_MS = 3000;
const MAX_LOOKS = 120;
const WAITS_AFTER_FAILURE_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const SIGN_IN_PAGE = "https://login.microsoftonline.com/";

interface FailedTries {
  readonly count: number;
  /** Never again when it failed too often, until Teams has a new sign-in. */
  readonly tryAgainAtMs: number;
}

const failedTries = new Map<string, FailedTries>();
let endingAccountIds: ReadonlyArray<string> = [];
let isTeamsOpen = false;
let isRenewing = false;
let loggedEnds = "";

/** Whether a sign-in that is over still gets renewed by itself, so nobody has to do anything yet. */
export function isTeamsRenewalExpected(): boolean {
  if (process.platform !== "darwin" || isTeamsOpen) return false;
  const isUntried = endingAccountIds.some((accountId) => !failedTries.has(accountId));
  return endingAccountIds.length === 0 || isUntried;
}

function readSignInEnd(accountId: string): number | undefined {
  const identity = parseTeamsAccountId(accountId);
  if (identity === undefined) return undefined;
  return getUnlockedTeamsAuthToken(identity.tenantId, identity.oid)?.expiresAtMs;
}

/** Lists the accounts whose sign-in is over or nearly so. */
function listEndingAccounts(store: StoreDb): ReadonlyArray<string> {
  return listConnectedChatAccountIds(store, "teams").filter((accountId) => {
    const endsAtMs = readSignInEnd(accountId) ?? 0;
    const isEnding = endsAtMs - Date.now() <= RENEW_BEFORE_END_MS;
    if (!isEnding) failedTries.delete(accountId);
    return isEnding;
  });
}

function hasNewSignIns(accountIds: ReadonlyArray<string>): boolean {
  try {
    return accountIds.every(
      (accountId) => (readSignInEnd(accountId) ?? 0) - Date.now() > RENEW_BEFORE_END_MS,
    );
  } catch {
    return false;
  }
}

/** Says when the sign-ins are over and nothing else about them, each time that changes. */
function logSignInEnds(store: StoreDb): void {
  const ends = listConnectedChatAccountIds(store, "teams")
    .map((accountId) => readSignInEnd(accountId))
    .map((endsAtMs) => (endsAtMs === undefined ? "over" : new Date(endsAtMs).toISOString()))
    .join(", ");
  if (ends === loggedEnds) return;
  loggedEnds = ends;
  process.stderr.write(`[airdustd] Teams sign-ins end: ${ends}\n`);
}

function noteFailedTry(accountId: string): void {
  const count = (failedTries.get(accountId)?.count ?? 0) + 1;
  const waitMs = WAITS_AFTER_FAILURE_MS[count - 1] ?? Infinity;
  failedTries.set(accountId, { count, tryAgainAtMs: Date.now() + waitMs });
}

/**
 * Waits for Teams to renew the sign-ins and has it quit. From the moment somebody opens Teams it is
 * theirs, and stays open.
 */
async function waitForSignIns(
  accountIds: ReadonlyArray<string>,
  isWanted: () => boolean,
): Promise<"renewed" | "failed" | "taken_over"> {
  let startedId: string | undefined;
  let isRenewed = false;
  for (let look = 0; look < MAX_LOOKS && isWanted() && !isRenewed; look += 1) {
    await NodeTimersPromises.setTimeout(LOOK_EVERY_MS);
    const run = await findTeamsRun().catch(() => undefined);
    startedId ??= run?.id;
    if (run !== undefined && (run.isShown || run.id !== startedId)) return "taken_over";
    isRenewed = hasNewSignIns(accountIds);
  }
  await quitHiddenTeams();
  return isRenewed ? "renewed" : "failed";
}

async function canStartTeams(): Promise<boolean> {
  if (!(await isSomeoneAtMac()) || !(await doesNetworkAnswer(SIGN_IN_PAGE))) return false;
  return (await findTeamsRun()) === undefined;
}

async function startTeamsFor(
  accountIds: ReadonlyArray<string>,
  isWanted: () => boolean,
): Promise<void> {
  const startedAtMs = Date.now();
  const result = await openTeamsHidden().then(
    () => waitForSignIns(accountIds, isWanted),
    () => "failed" as const,
  );
  if (isWanted()) {
    accountIds.filter((accountId) => !hasNewSignIns([accountId])).forEach(noteFailedTry);
  }
  const seconds = Math.round((Date.now() - startedAtMs) / 1000);
  process.stderr.write(
    `[airdustd] Teams was started for ${String(accountIds.length)} sign-ins: ${result} after ${String(seconds)} s\n`,
  );
}

async function renewEndingSignIns(store: StoreDb, isWanted: () => boolean): Promise<boolean> {
  endingAccountIds = listEndingAccounts(store);
  isTeamsOpen = endingAccountIds.length > 0 && (await findTeamsRun()) !== undefined;
  const accountIds = endingAccountIds.filter(
    (accountId) => Date.now() >= (failedTries.get(accountId)?.tryAgainAtMs ?? 0),
  );
  if (accountIds.length === 0 || isTeamsOpen || !(await canStartTeams()) || !isWanted())
    return false;
  await startTeamsFor(accountIds, isWanted);
  endingAccountIds = endingAccountIds.filter((accountId) => !hasNewSignIns([accountId]));
  return true;
}

/**
 * Keeps Teams readable while its app is closed. Only that app can renew its sign-ins, so shortly
 * before one is over the app is started hidden, and quits once it has new ones. Returns whether it
 * was started. Does nothing while somebody has Teams open, or while nobody uses this Mac, as the
 * people in Teams see when it runs.
 */
export async function renewTeamsSignIns(store: StoreDb, isWanted: () => boolean): Promise<boolean> {
  if (process.platform !== "darwin" || isRenewing || !isTeamsSessionUnlocked()) return false;
  const isStillWanted = () => isWanted() && isTeamsSessionUnlocked();
  isRenewing = true;
  try {
    logSignInEnds(store);
    return await renewEndingSignIns(store, isStillWanted);
  } finally {
    isRenewing = false;
  }
}
