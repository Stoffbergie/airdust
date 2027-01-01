// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import type { ChatSourceId } from "@airdust/contracts";
import { CHAT_SOURCE_NAMES, CHAT_SOURCES } from "@airdust/shared/accounts/chatSources";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { reportSyncError } from "../../../sync/syncAllProviders.ts";
import { isSignInAwaited, stopAllSignInWaits } from "../../accounts/runningSignInWaits.ts";
import type { AppUnlockResult, ChatAppModule } from "../../appModule.ts";
import { findChatAppOf, getChatApp, listChatApps } from "../../appModules.ts";
import { readConnectedAtMs, refreshChatInboxLabels } from "../../inbox/chatInboxProjection.ts";
import { refreshPeoplePresence } from "../../presence/chatPeoplePresence.ts";
import { forgetReachableChatConversations } from "../list/chatOpenedConversations.ts";
import { refreshPeoplePictures } from "../people/chatPeoplePictures.ts";
import {
  listConnectedChatAccountIds,
  recordMissingChatSessions,
  recordSignInsFound,
} from "./chatAccountHealth.ts";
import type { ChatDriver } from "./chatDriver.ts";
import { areChatRequestsPaused, keepChatReach } from "./chatReach.ts";
import { requireFullPass } from "./chatRequestPace.ts";
import { listEnabledJobs, storeSignedInAccounts } from "./chatSourceSync.ts";

const lastSyncs = new Map<ChatSourceId, Promise<void>>();
const waitingSyncs = new Map<ChatSourceId, Promise<void>>();

/**
 * Syncs a source once its running sync is done, so two never download the same messages. Everyone
 * who asks before that sync starts shares it.
 */
function syncAfterRunning(
  store: StoreDb,
  source: ChatSourceId,
  onChanged: () => void,
): Promise<void> {
  const waiting = waitingSyncs.get(source);
  if (waiting !== undefined) return waiting;
  const next = (lastSyncs.get(source) ?? Promise.resolve())
    .then(async () => {
      waitingSyncs.delete(source);
      await getChatApp(source).sync(store, onChanged);
    })
    .catch((err: unknown) => reportSyncError(source, err));
  waitingSyncs.set(source, next);
  lastSyncs.set(source, next);
  return next;
}

/** What the window hears once the sign-ins were read. The conversations follow on their own. */
export interface ChatConnectResult {
  readonly ok: boolean;
  /** False when every signed-in account is switched off, so nothing is downloaded. */
  readonly isReading: boolean;
  readonly signedInAccountIds?: ReadonlyArray<string> | undefined;
  /** The app can be read, but the account asked for is not signed in there, or none is. */
  readonly isSignInMissing: boolean;
  readonly error?: string | undefined;
}

const runningConnects = new Map<ChatSourceId, Promise<ChatConnectResult>>();

/** Sources whose last account was switched off while a Keychain unlock was still running. */
const pendingForgetSources = new Set<ChatSourceId>();

/** Grace window after a user unlock with workspaces found, while the UI enables one. */
const USER_UNLOCK_GRACE_MS = 5_000;

/** Sources explicitly unlocked by the user and when periodic cleanup may lock them if still unused. */
const userUnlockedUntilMs = new Map<ChatSourceId, number>();

/** Sources unlocked since launch, by hand or on its own, because macOS may ask for the Keychain. */
const triedSources = new Set<ChatSourceId>();

interface ChatConnectOptions {
  readonly onChanged: () => void;
  /** The one account to turn on, so that others found on the way stay off. */
  readonly wantedAccountId?: string | undefined;
}

/** Reads the sign-ins, and asks macOS for the Keychain only when there is no key that works. */
async function readSignIns(
  store: StoreDb,
  { id, signIn, listJobs }: ChatAppModule,
): Promise<AppUnlockResult> {
  if (signIn.lookAgain !== undefined && signIn.isUnlocked()) {
    await signIn.lookAgain();
    const { jobs, missingProblem } = listJobs(store);
    if (jobs.length > 0) return { ok: true };
    if (signIn.doesKeyFit?.() === true) {
      const error =
        missingProblem === "unreachable"
          ? `${CHAT_SOURCE_NAMES[id]} could not be reached. Airdust keeps trying.`
          : undefined;
      return { ok: false, problem: missingProblem, error };
    }
  }
  return signIn.unlock();
}

/** Has the app get a new sign-in out of sight for an account that was asked for and has none. */
async function renewMissingSignIn(
  store: StoreDb,
  app: ChatAppModule,
  accountId: string | undefined,
): Promise<void> {
  const { renewNow } = app.signIn;
  if (accountId === undefined || renewNow === undefined || !app.signIn.isUnlocked()) return;
  if (listUsableAccountIds(store, app).includes(accountId)) return;
  await renewNow(store, accountId).catch((err: unknown) => reportSyncError(app.id, err));
}

/** Lists the accounts of an app that have a sign-in to read with. */
export function listUsableAccountIds(
  store: StoreDb,
  { signIn, listJobs }: ChatAppModule,
): ReadonlyArray<string> {
  if (!signIn.isUnlocked()) return [];
  const accountIds = listJobs(store).jobs.map((job) => job.account.id);
  return accountIds.filter((accountId) => signIn.canUse?.(accountId) !== false);
}

/** Keeps the sign-ins of an app that no account is on for, while somebody waits for theirs. */
export function keepSignInsFor(source: ChatSourceId, durationMs: number): void {
  userUnlockedUntilMs.set(source, Date.now() + durationMs);
}

async function unlockAndStartSync(
  store: StoreDb,
  source: ChatSourceId,
  { onChanged, wantedAccountId }: ChatConnectOptions,
): Promise<ChatConnectResult> {
  const app = getChatApp(source);
  const { signIn, listJobs } = app;
  const { ok, error, problem = "signed_out" } = await readSignIns(store, app);
  await renewMissingSignIn(store, app, wantedAccountId);
  let isReading = false;
  let signedInAccountIds: ReadonlyArray<string> | undefined;
  if (signIn.isUnlocked()) {
    const found = listJobs(store);
    signedInAccountIds = listUsableAccountIds(store, app);
    storeSignedInAccounts(store, found, wantedAccountId);
    recordSignInsFound(store, signedInAccountIds);
    isReading = listEnabledJobs(store, found).length > 0;
    if (found.jobs.length > 0) readConnectedAtMs(store, source);
    if (isReading || !ok) userUnlockedUntilMs.delete(source);
    else if (found.jobs.length > 0 && userUnlockedUntilMs.has(source)) {
      userUnlockedUntilMs.set(source, Date.now() + USER_UNLOCK_GRACE_MS);
    }
  } else {
    userUnlockedUntilMs.delete(source);
    recordMissingChatSessions(store, source, { signedInIds: [], findProblem: () => problem });
  }
  store.bumpRevision();
  onChanged();
  if (isReading) void syncAfterRunning(store, source, onChanged);
  const isSignedIn =
    wantedAccountId === undefined
      ? signedInAccountIds !== undefined && signedInAccountIds.length > 0
      : signedInAccountIds?.includes(wantedAccountId);
  const canWait = signIn.listFolders !== undefined && problem === "signed_out";
  const isSignInMissing = canWait && isSignedIn !== true;
  return { ok, isReading, signedInAccountIds, isSignInMissing, error };
}

/**
 * Asks macOS for the sign-ins of Teams or Slack and starts reading their conversations. Joins a
 * connect that is already running, so macOS asks for the Keychain once.
 */
export function connectChatSource(
  store: StoreDb,
  source: ChatSourceId,
  options: ChatConnectOptions,
  isUserConnect = true,
): Promise<ChatConnectResult> {
  if (isUserConnect) {
    pendingForgetSources.delete(source);
    userUnlockedUntilMs.set(source, Number.POSITIVE_INFINITY);
  }
  const running = runningConnects.get(source);
  if (running !== undefined) return running;
  triedSources.add(source);
  const started = unlockAndStartSync(store, source, options).finally(() => {
    runningConnects.delete(source);
    if (pendingForgetSources.delete(source)) forgetUnusedSignIns(store, source, true);
  });
  runningConnects.set(source, started);
  return started;
}

function shouldReconnect(store: StoreDb, source: ChatSourceId): boolean {
  if (runningConnects.has(source)) return true;
  if (triedSources.has(source)) return false;
  return listConnectedChatAccountIds(store, source).length > 0;
}

async function reconnectChatSource(
  store: StoreDb,
  source: ChatSourceId,
  onChanged: () => void,
): Promise<void> {
  if (shouldReconnect(store, source)) await connectChatSource(store, source, { onChanged }, false);
}

/** Forgets the sign-ins of a source once its last account was signed out or switched off. */
function forgetUnusedSignIns(
  store: StoreDb,
  source: ChatSourceId,
  isExplicitDisable = false,
): void {
  if (listConnectedChatAccountIds(store, source).length > 0) {
    pendingForgetSources.delete(source);
    userUnlockedUntilMs.delete(source);
    return;
  }
  if (isSignInAwaited(source)) return;
  if (isExplicitDisable) userUnlockedUntilMs.delete(source);
  if (runningConnects.has(source)) {
    if (isExplicitDisable) pendingForgetSources.add(source);
    return;
  }
  const keepUntilMs = userUnlockedUntilMs.get(source);
  if (!isExplicitDisable && keepUntilMs !== undefined && Date.now() < keepUntilMs) return;
  userUnlockedUntilMs.delete(source);
  triedSources.delete(source);
  forgetReachableChatConversations(source);
  keepChatReach(source, []);
  const { signIn } = getChatApp(source);
  if (signIn.isUnlocked()) signIn.lock();
}

/**
 * Has the next pass read everything once chats are switched on or off, and locks a chat app
 * immediately once its last account is switched off.
 */
export function followChatSwitches(store: StoreDb, disabledSource?: ChatSourceId): void {
  requireFullPass();
  if (disabledSource !== undefined) {
    forgetUnusedSignIns(store, disabledSource, true);
    return;
  }
  for (const source of CHAT_SOURCES) forgetUnusedSignIns(store, source, false);
}

/** The chat apps whose sign-ins still have to be read after launch, which is all of them. */
export function listUnreadSignIns(): Set<ChatSourceId> {
  return new Set(CHAT_SOURCES);
}

async function refreshChatSource(
  store: StoreDb,
  source: ChatSourceId,
  { onChanged, onSignInsRead }: ChatSyncListeners,
): Promise<void> {
  if (areChatRequestsPaused(source)) return;
  forgetUnusedSignIns(store, source);
  if (getChatApp(source).signIn.isUnlocked()) {
    onSignInsRead(source);
    return syncAfterRunning(store, source, onChanged);
  }
  await reconnectChatSource(store, source, onChanged).finally(() => onSignInsRead(source));
  await lastSyncs.get(source);
}

/** Who hears about a sync while it runs. */
export interface ChatSyncListeners {
  readonly onChanged: () => void;
  /** The sign-ins of this source were read, or there are none; its messages can go out. */
  readonly onSignInsRead: (source: ChatSourceId) => void;
}

/**
 * Refreshes the chat apps side by side, those that need a connection only while there is one. After
 * a restart, or once an account is turned on again, this first picks up the sign-ins of a source
 * that was connected before.
 */
export async function syncChatProviders(
  store: StoreDb,
  options: ChatSyncListeners & { readonly sources?: ReadonlyArray<ChatSourceId> | undefined },
): Promise<void> {
  const { sources = CHAT_SOURCES } = options;
  await Promise.all(sources.map((source) => refreshChatSource(store, source, options)));
  if (!refreshChatInboxLabels(store)) return;
  store.bumpRevision();
  options.onChanged();
}

/** Finds an account that is signed in and turned on. */
export function findChatDriver(store: StoreDb, accountId: string): ChatDriver | undefined {
  const app = findChatAppOf(accountId);
  const apps = app !== undefined ? [app] : listChatApps();
  return apps
    .filter(({ signIn }) => signIn.isUnlocked())
    .flatMap(({ listJobs }) => listEnabledJobs(store, listJobs(store)))
    .find(({ account }) => account.id === accountId)?.driver;
}

/**
 * Reads who is there and what people look like, for as long as someone wants to know. Each account
 * starts in its own turn, because it first looks up its people in the store.
 */
export async function refreshChatPeople(
  store: StoreDb,
  isWanted: () => boolean,
  onChanged: () => void,
): Promise<void> {
  const unlocked = listChatApps().filter(({ signIn }) => signIn.isUnlocked());
  const drivers = unlocked.flatMap(({ listJobs }) => listJobs(store).jobs.map((job) => job.driver));
  const refreshes = drivers.flatMap((driver) =>
    [refreshPeoplePresence, refreshPeoplePictures].map((refresh) => async () => {
      if (await refresh(store, driver, isWanted)) onChanged();
    }),
  );
  let turn: Promise<void> = Promise.resolve();
  const running = refreshes.map((refresh) => {
    turn = turn.then(() => NodeTimersPromises.setImmediate());
    return turn.then(() => (isWanted() ? refresh() : undefined));
  });
  await Promise.all(running);
}

/** Zeroes and clears all memory-only Teams and Slack keys and session tokens on daemon shutdown. */
export function lockAllChatSessions(): void {
  stopAllSignInWaits();
  pendingForgetSources.clear();
  userUnlockedUntilMs.clear();
  triedSources.clear();
  forgetReachableChatConversations();
  for (const { signIn } of listChatApps()) signIn.lock();
}
