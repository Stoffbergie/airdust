// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import {
  forgetStartedTeams,
  readStartedTeams,
  rememberStartedTeams,
} from "../../store/startedTeams.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { listConnectedChatAccountIds } from "../chatAccountHealth.ts";
import { areChatRequestsPaused } from "../chatReach.ts";
import { doesNetworkAnswer } from "../networkLink.ts";
import { findTeamsRun, isSomeoneAtMac, openTeamsHidden, quitHiddenTeams } from "./teamsApp.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";
import { getUnlockedTeamsAuthToken, isTeamsSessionUnlocked } from "./tokenStore.ts";

/** Microsoft's sign-in library hands out the old sign-in until five minutes before its end. */
const RENEW_BEFORE_END_MS = 4 * 60_000;
const LOOK_EVERY_MS = 1000;
const MAX_LOOKS = 360;
const MAX_QUITS = 10;
const OPEN_TEAMS_RENEWS_WITHIN_MS = 3 * 60_000;
const WAITS_AFTER_FAILURE_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const SIGN_IN_PAGE = "https://login.microsoftonline.com/";

interface FailedTries {
  readonly count: number;
  /** Never again when it failed too often, until Teams has a new sign-in. */
  readonly tryAgainAtMs: number;
}

const failedTries = new Map<string, FailedTries>();
let isTeamsOpen = false;
/** Since when an account waits for an open Teams to renew a sign-in that is over. */
let waitsForOpenTeamsSinceMs: ReadonlyMap<string, number> = new Map();
let isRenewing = false;
let loggedEnds = "";

/**
 * Whether the sign-in of a Teams account gets renewed by itself, so nobody has to do anything yet.
 * Airdust sees to that while Teams is closed. A Teams that somebody opened does it soon or not at
 * all.
 */
export function isTeamsRenewalExpected(accountId: string): boolean {
  if (process.platform !== "darwin" || !accountId.startsWith("teams:")) return false;
  if (!isTeamsOpen) return !failedTries.has(accountId);
  const sinceMs = waitsForOpenTeamsSinceMs.get(accountId) ?? Date.now();
  return Date.now() - sinceMs < OPEN_TEAMS_RENEWS_WITHIN_MS;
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

/** Whether an account cannot be used only until its sign-in is renewed. */
export function isTeamsSignInComing(accountId: string): boolean {
  if (!isTeamsSessionUnlocked() || !isTeamsRenewalExpected(accountId)) return false;
  return !hasNewSignIns([accountId]);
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
 * Gives an open Teams its time per account, from the end of the sign-in. That time only starts with
 * a connection and somebody at the Mac, as Teams renews nothing while the Mac sleeps.
 */
async function noteOpenTeams(endingIds: ReadonlyArray<string>): Promise<void> {
  isTeamsOpen = true;
  const isSomeoneThere = await isSomeoneAtMac().catch(() => true);
  const canTeamsRenew = isSomeoneThere && !areChatRequestsPaused();
  const before = waitsForOpenTeamsSinceMs;
  const waitingIds = endingIds
    .filter((accountId) => (readSignInEnd(accountId) ?? 0) <= Date.now())
    .filter((accountId) => canTeamsRenew || before.has(accountId));
  waitsForOpenTeamsSinceMs = new Map(
    waitingIds.map((accountId) => [accountId, before.get(accountId) ?? Date.now()]),
  );
}

function noteClosedTeams(): void {
  isTeamsOpen = false;
  waitsForOpenTeamsSinceMs = new Map();
}

/**
 * Has the Teams that Airdust started quit, also one left from before a restart. It is no longer
 * Airdust's once somebody opened it, or when it does not quit after being asked a few times.
 */
async function quitStartedTeams(store: StoreDb): Promise<void> {
  const startedId = readStartedTeams(store);
  if (startedId === undefined) return;
  for (let ask = 0; ask < MAX_QUITS; ask += 1) {
    const run = await findTeamsRun();
    if (run === undefined || run.id !== startedId || run.isShown) break;
    await quitHiddenTeams().catch(() => undefined);
    await NodeTimersPromises.setTimeout(LOOK_EVERY_MS);
  }
  forgetStartedTeams(store);
}

/**
 * Waits for Teams to renew the sign-ins and has it quit. From the moment somebody opens Teams it is
 * theirs, and stays open.
 */
async function waitForSignIns(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  isWanted: () => boolean,
): Promise<"renewed" | "failed" | "taken_over"> {
  let startedId: string | undefined;
  let isOver = false;
  for (let look = 0; look < MAX_LOOKS && !isOver; look += 1) {
    await NodeTimersPromises.setTimeout(LOOK_EVERY_MS);
    const run = await findTeamsRun().catch(() => undefined);
    if (run !== undefined && startedId === undefined) {
      startedId = run.id;
      rememberStartedTeams(store, startedId);
    }
    if (run !== undefined && (run.isShown || run.id !== startedId)) {
      forgetStartedTeams(store);
      await noteOpenTeams(accountIds);
      return "taken_over";
    }
    isOver = startedId !== undefined && (hasNewSignIns(accountIds) || !isWanted());
  }
  await quitStartedTeams(store).catch(() => undefined);
  return hasNewSignIns(accountIds) ? "renewed" : "failed";
}

async function canStartTeams(): Promise<boolean> {
  if (areChatRequestsPaused() || !(await isSomeoneAtMac())) return false;
  if (!(await doesNetworkAnswer(SIGN_IN_PAGE))) return false;
  return (await findTeamsRun()) === undefined;
}

/** A try without a connection at its end says nothing about the sign-ins, so it does not count. */
async function startTeamsFor(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  isWanted: () => boolean,
): Promise<void> {
  const startedAtMs = Date.now();
  const result = await openTeamsHidden().then(
    () => waitForSignIns(store, accountIds, isWanted),
    () => "failed" as const,
  );
  if (isWanted() && (await doesNetworkAnswer(SIGN_IN_PAGE))) {
    accountIds.filter((accountId) => !hasNewSignIns([accountId])).forEach(noteFailedTry);
  }
  const seconds = Math.round((Date.now() - startedAtMs) / 1000);
  process.stderr.write(
    `[airdustd] Teams was started for ${String(accountIds.length)} sign-ins: ${result} after ${String(seconds)} s\n`,
  );
}

async function renewEndingSignIns(store: StoreDb, isWanted: () => boolean): Promise<boolean> {
  const endingIds = listEndingAccounts(store);
  if (endingIds.length > 0 && (await findTeamsRun()) !== undefined) {
    await noteOpenTeams(endingIds);
    return false;
  }
  noteClosedTeams();
  const accountIds = endingIds.filter(
    (accountId) => Date.now() >= (failedTries.get(accountId)?.tryAgainAtMs ?? 0),
  );
  if (accountIds.length === 0 || !(await canStartTeams()) || !isWanted()) return false;
  await startTeamsFor(store, accountIds, isWanted);
  return true;
}

/**
 * Keeps Teams readable while its app is closed. Only that app can renew its sign-ins, so shortly
 * before one is over the app is started hidden, and quits once it has new ones. Returns whether it
 * was started. Does nothing while somebody has Teams open, or while nobody uses this Mac, as the
 * people in Teams see when it runs.
 */
export async function renewTeamsSignIns(store: StoreDb, isWanted: () => boolean): Promise<boolean> {
  if (process.platform !== "darwin" || isRenewing) return false;
  const isStillWanted = () => isWanted() && isTeamsSessionUnlocked();
  isRenewing = true;
  try {
    await quitStartedTeams(store);
    if (!isTeamsSessionUnlocked()) return false;
    logSignInEnds(store);
    return await renewEndingSignIns(store, isStillWanted);
  } finally {
    isRenewing = false;
  }
}
