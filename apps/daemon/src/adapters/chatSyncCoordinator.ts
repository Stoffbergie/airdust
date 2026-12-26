import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatSourceId,
  listConnectedChatAccountIds,
  recordMissingChatSessions,
} from "./chatAccountHealth.ts";
import type { ChatDriver } from "./chatDriver.ts";
import { readConnectedAtMs, refreshChatInboxLabels } from "./chatInboxProjection.ts";
import { forgetReachableChatConversations } from "./chatOpenedConversations.ts";
import { refreshPeoplePictures } from "./chatPeoplePictures.ts";
import { refreshPeoplePresence } from "./chatPeoplePresence.ts";
import { listEnabledJobs, storeSignedInAccounts } from "./chatSourceSync.ts";
import {
  isSlackSessionUnlocked,
  lockSlackSession,
  unlockSlackSession,
} from "./slack/slackSessionReader.ts";
import { listSlackJobs, syncLiveSlackAsync } from "./slack/syncSlack.ts";
import { reportSyncError } from "./syncAllProviders.ts";
import { listTeamsJobs, syncLiveTeamsAsync } from "./teams/syncTeams.ts";
import { clearTeamsApiSessions } from "./teams/teamsApi.ts";
import {
  isTeamsSessionUnlocked,
  lockTeamsSession,
  unlockTeamsSession,
} from "./teams/tokenStore.ts";

const SOURCES = {
  teams: {
    unlock: () => unlockTeamsSession(),
    isUnlocked: isTeamsSessionUnlocked,
    listJobs: listTeamsJobs,
    sync: syncLiveTeamsAsync,
  },
  slack: {
    unlock: () => unlockSlackSession(),
    isUnlocked: isSlackSessionUnlocked,
    listJobs: listSlackJobs,
    sync: syncLiveSlackAsync,
  },
};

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
      await SOURCES[source].sync(store, onChanged);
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
  readonly error?: string | undefined;
}

const runningConnects = new Map<ChatSourceId, Promise<ChatConnectResult>>();

/** Sources unlocked since launch, by hand or on its own, because macOS may ask for the Keychain. */
const triedSources = new Set<ChatSourceId>();

async function unlockAndStartSync(
  store: StoreDb,
  source: ChatSourceId,
  onChanged: () => void,
): Promise<ChatConnectResult> {
  const { unlock, isUnlocked, listJobs } = SOURCES[source];
  const { ok, error, problem = "signed_out" } = await unlock();
  let isReading = false;
  if (isUnlocked()) {
    const found = listJobs(store);
    storeSignedInAccounts(store, found);
    isReading = listEnabledJobs(store, found).length > 0;
    if (found.jobs.length > 0) readConnectedAtMs(store, source);
  } else {
    recordMissingChatSessions(store, source, { signedInIds: [], problem });
  }
  store.bumpRevision();
  onChanged();
  void syncAfterRunning(store, source, onChanged);
  return { ok, isReading, error };
}

/**
 * Asks macOS for the sign-ins of Teams or Slack and starts reading their conversations. Joins a
 * connect that is already running, so macOS asks for the Keychain once.
 */
export function connectChatSource(
  store: StoreDb,
  source: ChatSourceId,
  onChanged: () => void,
): Promise<ChatConnectResult> {
  const running = runningConnects.get(source);
  if (running !== undefined) return running;
  triedSources.add(source);
  const started = unlockAndStartSync(store, source, onChanged).finally(() =>
    runningConnects.delete(source),
  );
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
  if (shouldReconnect(store, source)) await connectChatSource(store, source, onChanged);
}

async function refreshChatSource(
  store: StoreDb,
  source: ChatSourceId,
  { onChanged, onSignInsRead }: ChatSyncListeners,
): Promise<void> {
  if (SOURCES[source].isUnlocked()) {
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
 * Refreshes Teams and Slack side by side. After a restart, or once an account is turned on again,
 * this first picks up the sign-ins of a source that was connected before.
 */
export async function syncChatProviders(
  store: StoreDb,
  listeners: ChatSyncListeners,
): Promise<void> {
  await Promise.all([
    refreshChatSource(store, "teams", listeners),
    refreshChatSource(store, "slack", listeners),
  ]);
  if (!refreshChatInboxLabels(store)) return;
  store.bumpRevision();
  listeners.onChanged();
}

/** Finds an account that is signed in and turned on. */
export function findChatDriver(store: StoreDb, accountId: string): ChatDriver | undefined {
  return Object.values(SOURCES)
    .filter(({ isUnlocked }) => isUnlocked())
    .flatMap(({ listJobs }) => listEnabledJobs(store, listJobs(store)))
    .find(({ account }) => account.id === accountId)?.driver;
}

/** Reads who is there and what people look like, for as long as someone wants to know. */
export async function refreshChatPeople(
  store: StoreDb,
  isWanted: () => boolean,
  onChanged: () => void,
): Promise<void> {
  const unlocked = Object.values(SOURCES).filter(({ isUnlocked }) => isUnlocked());
  const drivers = unlocked.flatMap(({ listJobs }) => listJobs(store).jobs.map((job) => job.driver));
  await Promise.all(
    drivers.flatMap((driver) =>
      [refreshPeoplePresence, refreshPeoplePictures].map(async (refresh) => {
        if (await refresh(store, driver, isWanted)) onChanged();
      }),
    ),
  );
}

/** Zeroes and clears all memory-only Teams and Slack keys and session tokens on daemon shutdown. */
export function lockAllChatSessions(): void {
  triedSources.clear();
  forgetReachableChatConversations();
  clearTeamsApiSessions();
  lockTeamsSession();
  lockSlackSession();
}
