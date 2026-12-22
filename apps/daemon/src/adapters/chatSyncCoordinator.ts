import type { StoreDb } from "../store/StoreDb.ts";
export { syncLiveEventKitAsync } from "./syncLiveProviders.ts";
import { refreshChatInboxLabels } from "./chatInboxProjection.ts";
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

let lastSync: Promise<unknown> = Promise.resolve();

/** Lets one chat sync finish before the next starts, so two never download the same messages. */
function afterLastSync<T>(sync: () => Promise<T>): Promise<T> {
  const next = lastSync.then(sync, sync);
  lastSync = next.catch(() => undefined);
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

/** Explicitly unlocks Microsoft Teams Keychain session on user click and runs an immediate sync. */
export async function unlockAndSyncTeams(store: StoreDb): Promise<ChatUnlockRpcResult> {
  const unlocked = await unlockTeamsSession();
  if (!unlocked.ok) {
    return {
      ok: false,
      accountsFound: 0,
      channelsSynced: 0,
      messagesSynced: 0,
      error: unlocked.error,
    };
  }
  const synced = await afterLastSync(() => syncLiveTeamsAsync(store));
  return {
    ok: true,
    accountsFound: unlocked.accounts.length,
    channelsSynced: synced.channelsSynced,
    messagesSynced: synced.messagesSynced,
  };
}

/** Explicitly unlocks Slack Desktop Keychain session on user click and runs an immediate sync. */
export async function unlockAndSyncSlack(
  store: StoreDb,
  deps?: {
    readonly sessionDeps?: SlackSessionReaderDeps | undefined;
    readonly apiDeps?: SlackApiDeps | undefined;
  },
): Promise<ChatUnlockRpcResult> {
  const unlocked = await unlockSlackSession(deps?.sessionDeps);
  if (!unlocked.ok) {
    return {
      ok: false,
      accountsFound: 0,
      channelsSynced: 0,
      messagesSynced: 0,
      error: unlocked.error,
    };
  }
  const synced = await afterLastSync(() => syncLiveSlackAsync(store, deps?.apiDeps));
  const syncError =
    synced.errors !== undefined && synced.errors.length > 0 ? synced.errors.join("; ") : undefined;
  if (synced.channelsSynced === 0 && syncError !== undefined) {
    return {
      ok: false,
      accountsFound: unlocked.workspaces.length,
      channelsSynced: 0,
      messagesSynced: 0,
      error: syncError,
    };
  }
  return {
    ok: true,
    accountsFound: unlocked.workspaces.length,
    channelsSynced: synced.channelsSynced,
    messagesSynced: synced.messagesSynced,
    ...(syncError !== undefined ? { error: syncError } : {}),
  };
}

/** Refreshes already-unlocked Teams and Slack sessions without ever prompting Keychain. */
export async function syncUnlockedChatProviders(store: StoreDb): Promise<boolean> {
  if (!isTeamsSessionUnlocked() && !isSlackSessionUnlocked()) {
    return false;
  }
  const before = store.revision;
  if (isTeamsSessionUnlocked()) {
    await afterLastSync(() => syncLiveTeamsAsync(store));
  }
  if (isSlackSessionUnlocked()) {
    await afterLastSync(() => syncLiveSlackAsync(store));
  }
  if (refreshChatInboxLabels(store)) store.bumpRevision();
  return store.revision !== before;
}

/** Reports live in-memory Keychain unlock status for Microsoft Teams and Slack. */
export function getLiveChatUnlockState(): {
  readonly teamsUnlocked: boolean;
  readonly slackUnlocked: boolean;
} {
  return {
    teamsUnlocked: isTeamsSessionUnlocked(),
    slackUnlocked: isSlackSessionUnlocked(),
  };
}

/** Zeroes and clears all memory-only Teams and Slack keys and session tokens on daemon shutdown. */
export function lockAllChatSessions(): void {
  clearTeamsApiSessions();
  lockTeamsSession();
  lockSlackSession();
}
