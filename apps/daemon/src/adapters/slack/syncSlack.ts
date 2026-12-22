import type { StoreDb } from "../../store/StoreDb.ts";
import { type ChatAccountJob, syncChatSource } from "../chatSourceSync.ts";
import type { SlackApiDeps, SlackWorkspaceSession } from "./slackApi.ts";
import { createSlackDriver } from "./slackDriver.ts";
import {
  dropSlackSession,
  isSlackSessionUnlocked,
  listUnlockedSlackSessions,
  readMissingSlackSessionProblem,
  refreshSlackSessions,
} from "./slackSessionReader.ts";

/** Outcome summary of a live Slack Desktop sync pass. */
export interface SlackSyncOutcome {
  readonly unlocked: boolean;
  readonly workspacesSynced: number;
  readonly channelsSynced: number;
  readonly messagesSynced: number;
  readonly errors?: ReadonlyArray<string> | undefined;
}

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

/**
 * Syncs unlocked Slack Desktop workspaces, channels, DMs, and recent messages into isolated
 * per-workspace partitions. Never prompts Keychain when locked.
 */
export async function syncLiveSlackAsync(
  store: StoreDb,
  deps?: SlackApiDeps,
): Promise<SlackSyncOutcome> {
  if (!isSlackSessionUnlocked()) {
    return { unlocked: false, workspacesSynced: 0, channelsSynced: 0, messagesSynced: 0 };
  }
  refreshSlackSessions();
  const jobs = listUnlockedSlackSessions().map((session) => toAccountJob(store, session, deps));
  const result = await syncChatSource(store, {
    source: "slack",
    jobs,
    missingProblem: readMissingSlackSessionProblem(),
  });
  return {
    unlocked: true,
    workspacesSynced: result.accountsSynced,
    channelsSynced: result.channelsSynced,
    messagesSynced: result.messagesSynced,
    ...(result.errors.length > 0 ? { errors: result.errors } : {}),
  };
}
