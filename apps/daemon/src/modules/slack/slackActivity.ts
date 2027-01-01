// @effect-diagnostics globalDate:off
import { slackTsToMs } from "../chat/slackTime.ts";
import { classifyChatProblem } from "../chat/sync/chatProblem.ts";
import { isSlackApiError } from "./slackApiError.ts";
import { postBootOrCounts } from "./slackClientFallback.ts";
import {
  asRecord,
  asString,
  isSlackWorkspaceId,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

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

/** How long what one layer of a company's Slack answered can stand in for another. */
const OTHER_LAYER_COUNTS_MS = 2 * 60_000;

export type SlackActivityMap = ReadonlyMap<string, SlackConversationActivity>;

/** The last answer for each person in a company with more than one layer. */
const activityByPerson = new Map<
  string,
  { readonly accountId: string; readonly activity: SlackActivityMap; readonly atMs: number }
>();
const answeredFor = new WeakMap<SlackActivityMap, string>();

function toPersonKey({ enterpriseId, userId }: SlackWorkspaceSession): string | undefined {
  return enterpriseId === undefined ? undefined : `${enterpriseId}:${userId}`;
}

function rememberActivity(session: SlackWorkspaceSession, activity: SlackActivityMap): void {
  const key = toPersonKey(session);
  const { accountId } = session;
  answeredFor.set(activity, accountId);
  if (key !== undefined) activityByPerson.set(key, { accountId, activity, atMs: Date.now() });
}

/** Whether this is what another layer said, which can leave conversations out and be a bit old. */
export function isOtherLayerActivity(
  { accountId }: SlackWorkspaceSession,
  activity: SlackActivityMap | undefined,
): boolean {
  return activity !== undefined && answeredFor.get(activity) !== accountId;
}

/** What another layer said about the same conversations, as this one does not allow the request. */
function readOtherLayerActivity(session: SlackWorkspaceSession): SlackActivityMap | undefined {
  const known = activityByPerson.get(toPersonKey(session) ?? "");
  if (known === undefined || known.accountId === session.accountId) return undefined;
  if (Date.now() - known.atMs > OTHER_LAYER_COUNTS_MS) return undefined;
  return known.activity;
}

/**
 * Asks Slack in one request what is new and unread in every conversation. When this workspace does
 * not allow the request, returns what the rest of the company's Slack said, or nothing.
 */
export async function fetchSlackActivity(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<SlackActivityMap | undefined> {
  const fallbackTeamId = session.enterpriseTeamIds?.find(isSlackWorkspaceId);
  try {
    const data = await postBootOrCounts("client.counts", session, fallbackTeamId, deps);
    const rows = [data["channels"], data["mpims"], data["ims"]].flatMap((group) =>
      Array.isArray(group) ? (group as Array<unknown>) : [],
    );
    const repliesByChannel = asRecord(asRecord(data["threads"])["unread_count_by_channel"]);
    const activity = new Map(
      rows.map((raw) => [asString(asRecord(raw)["id"]), readActivity(raw, repliesByChannel)]),
    );
    rememberActivity(session, activity);
    return activity;
  } catch (err) {
    const problem = classifyChatProblem(err);
    if (!isSlackApiError(err) || problem === "signed_out" || problem === "rate_limited") throw err;
    return readOtherLayerActivity(session);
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
