import type { StoreDb } from "../../store/StoreDb.ts";
import { type ChatAccountJob, type ChatSourceJobs, syncChatSource } from "../chatSourceSync.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "./slackApi.ts";
import { createSlackDriver } from "./slackDriver.ts";
import {
  dropSlackSession,
  isSlackSessionUnlocked,
  listUnlockedSlackSessions,
  readMissingSlackSessionProblem,
  refreshSlackSessions,
} from "./slackSessionReader.ts";

function toAccountJob(
  store: StoreDb,
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): ChatAccountJob {
  return {
    account: {
      id: session.accountId,
      source: "slack",
      displayName: `${session.teamName} (${session.userName})`,
      label: session.teamName,
      address: session.userName,
      isPersonal: false,
      enabled: true,
      signatureText: "",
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
  return {
    source: "slack",
    jobs: listUnlockedSlackSessions().map((session) => toAccountJob(store, session, deps)),
    missingProblem: readMissingSlackSessionProblem(),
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
