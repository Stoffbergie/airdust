import type { StoreDb } from "../store/StoreDb.ts";
import { listConnectedChatAccountIds, recordMissingChatSessions } from "./chatAccountHealth.ts";
import { refreshChatInboxLabels } from "./chatInboxProjection.ts";
import { forgetReachableChatConversations } from "./chatOpenedConversations.ts";
import type { ChatProblemKind } from "./chatProblem.ts";
import type { SlackApiDeps } from "./slack/slackApi.ts";
import {
  isSlackSessionUnlocked,
  lockSlackSession,
  type SlackSessionReaderDeps,
  unlockSlackSession,
} from "./slack/slackSessionReader.ts";
import { syncLiveSlackAsync } from "./slack/syncSlack.ts";
import { syncLiveTeamsAsync } from "./teams/syncTeams.ts";
import { clearTeamsApiSessions } from "./teams/teamsApi.ts";
import {
  isTeamsSessionUnlocked,
  lockTeamsSession,
  unlockTeamsSession,
} from "./teams/tokenStore.ts";

const lastSyncs = new Map<"teams" | "slack", Promise<unknown>>();

/** Lets a sync finish before the next of its source starts, so two never read the same messages. */
function afterLastSync<T>(source: "teams" | "slack", sync: () => Promise<T>): Promise<T> {
  const next = (lastSyncs.get(source) ?? Promise.resolve()).then(sync);
  lastSyncs.set(
    source,
    next.catch(() => undefined),
  );
  return next;
}

/** Result returned to the UI after an explicit user-triggered chat session unlock. */
export interface ChatUnlockRpcResult {
  readonly ok: boolean;
  readonly accountsFound: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
  readonly error?: string | undefined;
}

function describeFailedUnlock(accountsFound: number, error: string | undefined) {
  return { ok: false, accountsFound, channelsSynced: 0, messagesSynced: 0, error };
}

function recordFailedUnlock(
  store: StoreDb,
  source: "teams" | "slack",
  problem: ChatProblemKind = "signed_out",
): void {
  if (recordMissingChatSessions(store, source, { signedInIds: [], problem })) store.bumpRevision();
}

const runningUnlocks = new Map<"teams" | "slack", Promise<ChatUnlockRpcResult>>();

/** Sources unlocked since launch, by hand or on its own, because macOS may ask for the Keychain. */
const triedSources = new Set<"teams" | "slack">();

/** Joins an unlock that is already running, so macOS asks for the Keychain once. */
function shareUnlock(
  source: "teams" | "slack",
  unlock: () => Promise<ChatUnlockRpcResult>,
): Promise<ChatUnlockRpcResult> {
  const running = runningUnlocks.get(source);
  if (running !== undefined) return running;
  triedSources.add(source);
  const started = unlock().finally(() => runningUnlocks.delete(source));
  runningUnlocks.set(source, started);
  return started;
}

/** Asks macOS for the Microsoft Teams sign-ins and runs an immediate sync. */
export function unlockAndSyncTeams(store: StoreDb): Promise<ChatUnlockRpcResult> {
  return shareUnlock("teams", () => runTeamsUnlock(store));
}

async function runTeamsUnlock(store: StoreDb): Promise<ChatUnlockRpcResult> {
  const unlocked = await unlockTeamsSession();
  if (!isTeamsSessionUnlocked()) recordFailedUnlock(store, "teams", unlocked.problem);
  const synced = await afterLastSync("teams", () => syncLiveTeamsAsync(store));
  if (!unlocked.ok) return describeFailedUnlock(0, unlocked.error);
  return {
    ok: true,
    accountsFound: unlocked.accounts.length,
    channelsSynced: synced.channelsSynced,
    messagesSynced: synced.messagesSynced,
  };
}

interface SlackUnlockDeps {
  readonly sessionDeps?: SlackSessionReaderDeps | undefined;
  readonly apiDeps?: SlackApiDeps | undefined;
}

/** Asks macOS for the Slack Desktop sign-ins and runs an immediate sync. */
export function unlockAndSyncSlack(
  store: StoreDb,
  deps?: SlackUnlockDeps,
): Promise<ChatUnlockRpcResult> {
  return shareUnlock("slack", () => runSlackUnlock(store, deps));
}

async function runSlackUnlock(
  store: StoreDb,
  deps?: SlackUnlockDeps,
): Promise<ChatUnlockRpcResult> {
  const unlocked = await unlockSlackSession(deps?.sessionDeps);
  if (!isSlackSessionUnlocked()) recordFailedUnlock(store, "slack", unlocked.problem);
  const synced = await afterLastSync("slack", () => syncLiveSlackAsync(store, deps?.apiDeps));
  if (!unlocked.ok) return describeFailedUnlock(0, unlocked.error);
  const syncError =
    synced.errors !== undefined && synced.errors.length > 0 ? synced.errors.join("; ") : undefined;
  if (synced.channelsSynced === 0 && syncError !== undefined) {
    return describeFailedUnlock(unlocked.workspaces.length, syncError);
  }
  return {
    ok: true,
    accountsFound: unlocked.workspaces.length,
    channelsSynced: synced.channelsSynced,
    messagesSynced: synced.messagesSynced,
    ...(syncError !== undefined ? { error: syncError } : {}),
  };
}

function shouldReconnect(store: StoreDb, source: "teams" | "slack"): boolean {
  if (triedSources.has(source)) return false;
  return listConnectedChatAccountIds(store, source).length > 0;
}

async function refreshTeams(store: StoreDb, onChanged: () => void): Promise<void> {
  if (isTeamsSessionUnlocked()) {
    await afterLastSync("teams", () => syncLiveTeamsAsync(store, undefined, onChanged));
  } else if (shouldReconnect(store, "teams")) {
    await unlockAndSyncTeams(store);
    onChanged();
  }
}

async function refreshSlack(store: StoreDb, onChanged: () => void): Promise<void> {
  if (isSlackSessionUnlocked()) {
    await afterLastSync("slack", () => syncLiveSlackAsync(store, undefined, onChanged));
  } else if (shouldReconnect(store, "slack")) {
    await unlockAndSyncSlack(store);
    onChanged();
  }
}

/**
 * Refreshes Teams and Slack side by side. After a restart, or once an account is turned on again,
 * this first picks up the sign-ins of a source that was connected before.
 */
export async function syncChatProviders(store: StoreDb, onChanged: () => void): Promise<void> {
  await Promise.all([refreshTeams(store, onChanged), refreshSlack(store, onChanged)]);
  if (!refreshChatInboxLabels(store)) return;
  store.bumpRevision();
  onChanged();
}

/** Zeroes and clears all memory-only Teams and Slack keys and session tokens on daemon shutdown. */
export function lockAllChatSessions(): void {
  triedSources.clear();
  forgetReachableChatConversations();
  clearTeamsApiSessions();
  lockTeamsSession();
  lockSlackSession();
}
