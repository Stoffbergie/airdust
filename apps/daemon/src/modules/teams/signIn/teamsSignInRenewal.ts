// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { doesNetworkAnswer } from "../../../mac/networkLink.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { listConnectedChatAccountIds } from "../../chat/sync/chatAccountHealth.ts";
import { areChatRequestsPaused } from "../../chat/sync/chatReach.ts";
import { isMacInUse } from "../../presence/macPresence.ts";
import {
  forgetStartedTeams,
  readStartedTeams,
  rememberStartedTeams,
} from "../store/startedTeams.ts";
import {
  canRestartTeams,
  findTeamsRun,
  keepTeamsHidden,
  openTeamsHidden,
  quitHiddenTeams,
  quitUnusedTeams,
  type TeamsRun,
} from "./teamsApp.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";
import { getUnlockedTeamsAuthToken, isTeamsSessionUnlocked } from "./tokenStore.ts";

/** Microsoft's sign-in library hands out the old sign-in until five minutes before its end. */
const RENEW_BEFORE_END_MS = 4 * 60_000;
const LOOK_EVERY_MS = 1000;
const MAX_LOOKS = 360;
const MAX_QUITS = 10;
/** Three minutes, as there is a look every 15 seconds while the Mac is awake. */
const MAX_LOOKS_AT_OPEN_TEAMS = 12;
/**
 * How long somebody who asked for a sign-in waits before they are asked to help. It takes about 35
 * s.
 */
const RENEW_NOW_MS = 90_000;
const WAITS_AFTER_FAILURE_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const SIGN_IN_PAGE = "https://login.microsoftonline.com/";

interface FailedTries {
  /** Stays the same the first time somebody opens Teams meanwhile, as that may be by chance. */
  readonly count: number;
  readonly wasTakenOver: boolean;
  /** Never again when it failed too often, until Teams has a new sign-in. */
  readonly tryAgainAtMs: number;
}

/** What Teams is started for. */
interface RenewalTry {
  readonly accountIds: ReadonlyArray<string>;
  readonly listMissing: () => ReadonlyArray<string>;
  readonly isWanted: () => boolean;
  readonly giveUpAtMs?: number | undefined;
  /** For a Teams that was open before, which is not Airdust's to quit. */
  readonly staysOpen?: boolean | undefined;
}

const failedTries = new Map<string, FailedTries>();
let isTeamsOpen = false;
/** How often an open Teams could have renewed the sign-in of an account that is over. */
let looksAtOpenTeams: ReadonlyMap<string, number> = new Map();
/** Accounts Teams was started for, until their chats are read with the new sign-in. */
let renewingIds: ReadonlyArray<string> = [];
let isRenewing = false;
let loggedEnds = "";

/**
 * Whether the sign-in of a Teams account gets renewed by itself, so nobody has to do anything yet.
 * Airdust sees to that while Teams is closed. A Teams that somebody opened does it soon or not at
 * all.
 */
export function isTeamsRenewalExpected(accountId: string): boolean {
  if (process.platform !== "darwin" || !accountId.startsWith("teams:")) return false;
  if (renewingIds.includes(accountId)) return true;
  if (!isTeamsOpen) return (failedTries.get(accountId)?.count ?? 0) === 0;
  return (looksAtOpenTeams.get(accountId) ?? 0) < MAX_LOOKS_AT_OPEN_TEAMS;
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

function hasNewSignIn(accountId: string): boolean {
  try {
    return (readSignInEnd(accountId) ?? 0) - Date.now() > RENEW_BEFORE_END_MS;
  } catch {
    return false;
  }
}

/** Lists which of these accounts are still turned on and have no new sign-in. */
function listNotRenewed(store: StoreDb, accountIds: ReadonlyArray<string>): ReadonlyArray<string> {
  const connectedIds = listConnectedChatAccountIds(store, "teams");
  return accountIds.filter((id) => connectedIds.includes(id) && !hasNewSignIn(id));
}

/** Whether an account cannot be used only until its sign-in is renewed. */
export function isTeamsSignInComing(accountId: string): boolean {
  if (!isTeamsSessionUnlocked()) return false;
  if (renewingIds.includes(accountId)) return true;
  return isTeamsRenewalExpected(accountId) && !hasNewSignIn(accountId);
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

function noteFailedTry(accountId: string, wasTakenOver: boolean): void {
  const lastTry = failedTries.get(accountId);
  const isFirstTakeOver = wasTakenOver && lastTry?.wasTakenOver !== true;
  const count = (lastTry?.count ?? 0) + (isFirstTakeOver ? 0 : 1);
  const waitMs = WAITS_AFTER_FAILURE_MS[Math.max(count - 1, 0)] ?? Infinity;
  failedTries.set(accountId, { count, wasTakenOver, tryAgainAtMs: Date.now() + waitMs });
}

function isSignInPageUp(): Promise<boolean> {
  return doesNetworkAnswer({ page: SIGN_IN_PAGE, countsOutages: false });
}

async function canTeamsRenew(): Promise<boolean> {
  if (areChatRequestsPaused() || !(await isMacInUse())) return false;
  return isSignInPageUp();
}

/**
 * Gives an open Teams its time per account, from the end of the sign-in. Only a look at which Teams
 * could renew it counts, so not while the Mac sleeps or Microsoft cannot be reached.
 */
async function noteOpenTeams(endingIds: ReadonlyArray<string>): Promise<void> {
  isTeamsOpen = true;
  const looks = endingIds
    .filter((accountId) => (readSignInEnd(accountId) ?? 0) <= Date.now())
    .map((accountId) => [accountId, looksAtOpenTeams.get(accountId) ?? 0] as const);
  const isWaiting = looks.some(([, count]) => count < MAX_LOOKS_AT_OPEN_TEAMS);
  const added = isWaiting && (await canTeamsRenew().catch(() => true)) ? 1 : 0;
  looksAtOpenTeams = new Map(looks.map(([accountId, count]) => [accountId, count + added]));
}

function noteClosedTeams(): void {
  isTeamsOpen = false;
  looksAtOpenTeams = new Map();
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

async function rememberTeamsRun(store: StoreDb): Promise<TeamsRun | undefined> {
  const run = await findTeamsRun().catch(() => undefined);
  if (run !== undefined) rememberStartedTeams(store, run.id);
  return run;
}

/** A look that fails says nothing, so Teams still counts as open then. */
async function findStartedRun(
  store: StoreDb,
  startedId: string | undefined,
): Promise<TeamsRun | undefined> {
  if (startedId === undefined) return rememberTeamsRun(store);
  return findTeamsRun().catch(() => ({ id: startedId, isShown: false }));
}

function isStillAwaited({ listMissing, isWanted, giveUpAtMs = Infinity }: RenewalTry): boolean {
  return isWanted() && Date.now() < giveUpAtMs && listMissing().length > 0;
}

/**
 * Waits for Teams to renew the sign-ins and has it quit, unless it was open before. From the moment
 * somebody opens Teams it is theirs, and stays open.
 */
async function waitForSignIns(
  store: StoreDb,
  renewal: RenewalTry,
): Promise<"renewed" | "failed" | "taken_over"> {
  let startedId = (await rememberTeamsRun(store))?.id;
  await keepTeamsHidden().catch((err: unknown) => {
    process.stderr.write(`[airdustd] Teams could not be kept hidden: ${String(err)}\n`);
  });
  let isOver = false;
  for (let look = 0; look < MAX_LOOKS && !isOver; look += 1) {
    await NodeTimersPromises.setTimeout(LOOK_EVERY_MS);
    const run = await findStartedRun(store, startedId);
    startedId ??= run?.id;
    if (run !== undefined && (run.isShown || run.id !== startedId)) {
      forgetStartedTeams(store);
      await noteOpenTeams(renewal.accountIds);
      return "taken_over";
    }
    const isAwaited = isStillAwaited(renewal);
    isOver = startedId !== undefined && (run === undefined || !isAwaited);
  }
  if (renewal.staysOpen === true) forgetStartedTeams(store);
  else await quitStartedTeams(store).catch(() => undefined);
  return renewal.listMissing().length === 0 ? "renewed" : "failed";
}

async function canStartTeams(): Promise<boolean> {
  return (await canTeamsRenew()) && (await findTeamsRun()) === undefined;
}

/** A try without a connection at its end says nothing about the sign-ins, so it does not count. */
async function startTeamsFor(store: StoreDb, renewal: RenewalTry): Promise<void> {
  const { accountIds, listMissing, isWanted } = renewal;
  const startedAtMs = Date.now();
  renewingIds = accountIds;
  const result = await openTeamsHidden().then(
    () => waitForSignIns(store, renewal),
    () => "failed" as const,
  );
  if (isWanted() && (await isSignInPageUp())) {
    listMissing().forEach((accountId) => noteFailedTry(accountId, result === "taken_over"));
  }
  renewingIds = accountIds.filter(hasNewSignIn);
  const seconds = Math.round((Date.now() - startedAtMs) / 1000);
  process.stderr.write(
    `[airdustd] Teams was started for ${String(accountIds.length)} sign-ins: ${result} after ${String(seconds)} s\n`,
  );
}

async function renewEndingSignIns(store: StoreDb, isWanted: () => boolean): Promise<boolean> {
  const endingIds = listEndingAccounts(store);
  const openRun = endingIds.length > 0 ? await findTeamsRun() : undefined;
  if (openRun !== undefined) {
    await noteOpenTeams(endingIds);
    const leftIds = listLeftByOpenTeams(endingIds);
    const listMissing = () => listNotRenewed(store, leftIds);
    return (
      leftIds.length > 0 &&
      restartTeamsFor(store, openRun, { accountIds: leftIds, listMissing, isWanted })
    );
  }
  noteClosedTeams();
  const accountIds = endingIds.filter(
    (accountId) => Date.now() >= (failedTries.get(accountId)?.tryAgainAtMs ?? 0),
  );
  if (accountIds.length === 0 || !(await canStartTeams()) || !isWanted()) return false;
  const listMissing = () => listNotRenewed(store, accountIds);
  await startTeamsFor(store, { accountIds, listMissing, isWanted });
  return true;
}

/**
 * Starts an open Teams again out of sight, as it only renews the account it shows while it is open.
 * Leaves it alone while somebody uses it or is in a call. It stays open afterwards, as it was.
 */
async function restartTeamsFor(
  store: StoreDb,
  run: TeamsRun,
  renewal: RenewalTry,
): Promise<boolean> {
  if (!(await canTeamsRenew()) || !(await canRestartTeams(run))) return false;
  await quitUnusedTeams();
  for (let look = 0; look < MAX_QUITS && (await findTeamsRun()) !== undefined; look += 1) {
    await NodeTimersPromises.setTimeout(LOOK_EVERY_MS);
  }
  if ((await findTeamsRun()) !== undefined) return false;
  await startTeamsFor(store, { ...renewal, staysOpen: true });
  if ((await findTeamsRun()) === undefined) {
    await openTeamsHidden();
    await keepTeamsHidden();
  }
  return true;
}

/**
 * Gets a new sign-in for an account somebody asked for, with Teams out of sight. Says whether it is
 * there. Nothing happens while Teams is used.
 */
export async function renewTeamsSignInNow(store: StoreDb, accountId: string): Promise<boolean> {
  if (process.platform !== "darwin" || isRenewing) return false;
  const renewal: RenewalTry = {
    accountIds: [accountId],
    listMissing: () => (hasNewSignIn(accountId) ? [] : [accountId]),
    isWanted: isTeamsSessionUnlocked,
    giveUpAtMs: Date.now() + RENEW_NOW_MS,
  };
  isRenewing = true;
  try {
    const run = await findTeamsRun();
    if (run !== undefined) await restartTeamsFor(store, run, renewal);
    else if (await canStartTeams()) await startTeamsFor(store, renewal);
    return hasNewSignIn(accountId);
  } finally {
    renewingIds = [];
    isRenewing = false;
  }
}

/** Lists the accounts an open Teams had its time for, and whose last try is long enough ago. */
function listLeftByOpenTeams(endingIds: ReadonlyArray<string>): ReadonlyArray<string> {
  return endingIds.filter(
    (accountId) =>
      (looksAtOpenTeams.get(accountId) ?? 0) >= MAX_LOOKS_AT_OPEN_TEAMS &&
      Date.now() >= (failedTries.get(accountId)?.tryAgainAtMs ?? 0),
  );
}

/**
 * Keeps Teams readable while its app is closed. Only that app can renew its sign-ins, so shortly
 * before one is over the app is started hidden, and quits once it has new ones. Has the chats read
 * after that, and returns whether it was started. Does nothing while somebody has Teams open, or
 * while nobody uses this Mac, as the people in Teams see when it runs.
 */
export async function renewTeamsSignIns(
  store: StoreDb,
  isWanted: () => boolean,
  readChats: () => Promise<void>,
): Promise<boolean> {
  if (process.platform !== "darwin" || isRenewing) return false;
  const isStillWanted = () => isWanted() && isTeamsSessionUnlocked();
  isRenewing = true;
  try {
    await quitStartedTeams(store);
    if (!isStillWanted()) return false;
    logSignInEnds(store);
    const wasStarted = await renewEndingSignIns(store, isStillWanted);
    if (wasStarted) await readChats();
    return wasStarted;
  } finally {
    renewingIds = [];
    isRenewing = false;
  }
}
