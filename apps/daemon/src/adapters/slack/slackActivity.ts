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
  /** Unread replies in threads they follow here, which `latestTs` does not say. */
  readonly unreadReplies: number;
  readonly latestMs: number;
  readonly readUpToMs: number;
  readonly readMarkMs: number;
  readonly mayHaveUnreadMention: boolean;
  readonly isMuted?: boolean | undefined;
}

function readActivity(
  raw: unknown,
  repliesByChannel: Record<string, unknown>,
): SlackConversationActivity {
  const row = asRecord(raw);
  const latestTs = asString(row["latest"]) || "0";
  const latestMs = slackTsToMs(latestTs) || 0;
  const lastReadMs = slackTsToMs(asString(row["last_read"])) || 0;
  const isRead = row["has_unreads"] !== true;
  const rawMuted = row["is_muted"] ?? row["muted"];
  const isMuted = typeof rawMuted === "boolean" ? rawMuted : undefined;
  return {
    latestTs,
    unreadReplies: Number(repliesByChannel[asString(row["id"])] ?? 0),
    latestMs,
    readUpToMs: isRead ? Math.max(lastReadMs, latestMs) : lastReadMs,
    readMarkMs: lastReadMs,
    mayHaveUnreadMention: row["mention_count"] !== 0,
    ...(isMuted !== undefined ? { isMuted } : {}),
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
    const repliesByChannel = asRecord(asRecord(data["threads"])["unread_count_by_channel"]);
    return new Map(
      rows.map((raw) => [asString(asRecord(raw)["id"]), readActivity(raw, repliesByChannel)]),
    );
  } catch (err) {
    const problem = classifyChatProblem(err);
    if (!isSlackApiError(err) || problem === "signed_out" || problem === "rate_limited") throw err;
    return undefined;
  }
}

async function fetchMutedForTeam(
  session: SlackWorkspaceSession,
  workspaceTeamId: string | undefined,
  deps?: SlackApiDeps,
): Promise<ReadonlySet<string> | undefined> {
  try {
    const data = await slackPostForWorkspace({
      method: "users.prefs.get",
      session,
      params: {},
      workspaceTeamId,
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

/** Reads `muted_channels` preferences for every workspace team present in a Slack listing. */
export async function fetchSlackMutedByTeam(
  session: SlackWorkspaceSession,
  teamIds: ReadonlyArray<string>,
  deps?: SlackApiDeps,
): Promise<ReadonlyMap<string, ReadonlySet<string> | undefined>> {
  const unique = [...new Set(teamIds.filter((id) => id.length > 0))];
  const targets = unique.length > 0 ? unique : [session.teamId];
  const pairs = await Promise.all(
    targets.map(async (teamId) => {
      const workspaceTeamId = isSlackWorkspaceId(teamId) ? teamId : undefined;
      return [teamId, await fetchMutedForTeam(session, workspaceTeamId, deps)] as const;
    }),
  );
  return new Map(pairs);
}
