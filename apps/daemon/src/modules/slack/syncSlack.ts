import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { areChatRequestsPaused } from "../chat/sync/chatReach.ts";
import {
  type ChatAccountJob,
  type ChatSourceJobs,
  lookForChatNews,
  syncChatSource,
} from "../chat/sync/chatSourceSync.ts";
import {
  dropSlackSession,
  isSlackSessionUnlocked,
  isSlackSilent,
  listUnlockedSlackSessions,
  readMissingSlackSessionProblem,
  refreshSlackSessions,
} from "./signIn/slackSessionReader.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "./slackApi.ts";
import { createSlackDriver } from "./slackDriver.ts";

/**
 * Adds the address of a workspace to its name when another one, signed in or not, is called the
 * same.
 */
function nameWorkspace(
  store: StoreDb,
  { accountId, teamName, domain }: SlackWorkspaceSession,
  sessions: ReadonlyArray<SlackWorkspaceSession>,
): string {
  if (domain === undefined) return teamName;
  const isShared = sessions.some(
    (other) => other.accountId !== accountId && other.teamName === teamName,
  );
  const listed = sqlGet(
    store.db,
    `SELECT 1 FROM accounts
     WHERE source = 'slack' AND id NOT LIKE '%:detected' AND id <> ? AND label = ?`,
    accountId,
    teamName,
  );
  return isShared || listed !== undefined ? `${teamName} (${domain})` : teamName;
}

function toAccountJob(
  store: StoreDb,
  { session, label }: { readonly session: SlackWorkspaceSession; readonly label: string },
  deps?: SlackApiDeps,
): ChatAccountJob {
  return {
    account: {
      id: session.accountId,
      source: "slack",
      displayName: `${label} (${session.userName})`,
      label,
      address: session.userName,
      isPersonal: false,
      enabled: true,
      metaJson: JSON.stringify({
        teamId: session.teamId,
        userId: session.userId,
        ...(session.enterpriseId !== undefined ? { enterpriseId: session.enterpriseId } : {}),
      }),
    },
    driver: createSlackDriver(store, session, deps),
    onSignedOut: () => dropSlackSession(session),
  };
}

/** Lists the signed-in workspaces of the unlocked Slack session. */
export function listSlackJobs(store: StoreDb, deps?: SlackApiDeps): ChatSourceJobs {
  const sessions = listUnlockedSlackSessions();
  return {
    source: "slack",
    jobs: sessions.map((session) =>
      toAccountJob(store, { session, label: nameWorkspace(store, session, sessions) }, deps),
    ),
    missingProblem: readMissingSlackSessionProblem(),
    isSilent: isSlackSilent(),
  };
}

/**
 * Syncs unlocked Slack Desktop workspaces, channels, DMs, and recent messages into isolated
 * per-workspace partitions. Never prompts Keychain when locked.
 */
export async function syncLiveSlackAsync(
  store: StoreDb,
  onChanged?: () => void,
  deps?: SlackApiDeps,
): Promise<void> {
  if (!isSlackSessionUnlocked()) return;
  refreshSlackSessions();
  await syncChatSource(store, listSlackJobs(store, deps), onChanged);
}

/** Asks each workspace what is new, so that one that takes long does not hold up the others. */
export async function lookForSlackNews(store: StoreDb, onChanged: () => void): Promise<void> {
  if (!isSlackSessionUnlocked() || areChatRequestsPaused("slack")) return;
  await lookForChatNews(store, listSlackJobs(store), onChanged);
}
