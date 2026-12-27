import { classifyChatProblem } from "../chatProblem.ts";
import { postBootOrCounts } from "./slackClientFallback.ts";
import {
  asRecord,
  asString,
  isSlackApiError,
  isSlackWorkspaceId,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { slackTsToMs } from "./slackMessage.ts";

/** Newest message and read position of one Slack conversation. */
export interface SlackConversationActivity {
  readonly latestTs: string;
  readonly latestMs: number;
  readonly readUpToMs: number;
  readonly readMarkMs: number;
  readonly mayHaveUnreadMention: boolean;
  readonly isMuted?: boolean | undefined;
}

function readActivity(raw: unknown): SlackConversationActivity {
  const row = asRecord(raw);
  const latestTs = asString(row["latest"]) || "0";
  const latestMs = slackTsToMs(latestTs) || 0;
  const lastReadMs = slackTsToMs(asString(row["last_read"])) || 0;
  const isRead = row["has_unreads"] !== true;
  const isMuted = row["is_muted"] === true || row["muted"] === true;
  return {
    latestTs,
    latestMs,
    readUpToMs: isRead ? Math.max(lastReadMs, latestMs) : lastReadMs,
    readMarkMs: lastReadMs,
    mayHaveUnreadMention: row["mention_count"] !== 0,
    ...(isMuted ? { isMuted: true } : {}),
  };
}

/**
 * Asks Slack in one request what is new and unread in every conversation. Returns nothing when this
 * workspace does not allow the request.
 */
export async function fetchSlackActivity(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ReadonlyMap<string, SlackConversationActivity> | undefined> {
  const fallbackTeamId = session.enterpriseTeamIds?.find(isSlackWorkspaceId);
  try {
    const data = await postBootOrCounts("client.counts", session, fallbackTeamId, deps);
    const rows = [data["channels"], data["mpims"], data["ims"]].flatMap((group) =>
      Array.isArray(group) ? (group as Array<unknown>) : [],
    );
    return new Map(rows.map((raw) => [asString(asRecord(raw)["id"]), readActivity(raw)]));
  } catch (err) {
    const problem = classifyChatProblem(err);
    if (!isSlackApiError(err) || problem === "signed_out" || problem === "rate_limited") throw err;
    return undefined;
  }
}

/**
 * Reads the comma-separated `muted_channels` preference for a Slack workspace, or undefined on
 * failure.
 */
export async function fetchSlackMutedChannelIds(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ReadonlySet<string> | undefined> {
  try {
    const data = await slackPostForWorkspace({
      method: "users.prefs.get",
      session,
      params: {},
      deps,
    });
    const raw = asString(asRecord(data["prefs"])["muted_channels"]);
    const ids = raw
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
    return new Set(ids);
  } catch {
    return undefined;
  }
}
