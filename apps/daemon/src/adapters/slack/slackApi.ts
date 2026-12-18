// @effect-diagnostics globalDate:off
import type { AvatarTint } from "@airdust/contracts";

import { buildSenderVisual } from "../teams/teamsParser.ts";
import { fetchSlackConversations, type ParsedSlackConversation } from "./slackConversations.ts";
import {
  asRecord,
  asString,
  clearSlackApiCaches,
  isTrustedSlackUrl,
  resolveSlackUserName,
  type SlackApiDeps,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";

export {
  clearSlackApiCaches,
  fetchSlackConversations,
  isTrustedSlackUrl,
  type ParsedSlackConversation,
  type SlackApiDeps,
  type SlackWorkspaceSession,
};

/** Parsed Slack message ready for per-workspace storage and FTS5 indexing. */
export interface ParsedSlackMessage {
  readonly externalId: string;
  readonly parentExternalId?: string | undefined;
  readonly senderSubjectId: string;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly bodyText: string;
  readonly isMention: boolean;
  readonly replyCount: number;
}

function formatSlackAccountId(teamId: string, userId: string): string {
  return `slack:${teamId}:${userId}`;
}

/** Validates an in-memory `xoxc-` token + `d` cookie pair via `auth.test`. */
export async function slackAuthTest(
  xoxcToken: string,
  dCookie: string,
  deps?: SlackApiDeps,
): Promise<SlackWorkspaceSession | undefined> {
  try {
    const data = await slackPostForm("auth.test", { xoxcToken, dCookie }, {}, deps);
    const teamId = asString(data["team_id"]);
    const userId = asString(data["user_id"]);
    if (teamId.length === 0 || userId.length === 0) return undefined;
    const rawEnterpriseId = asString(data["enterprise_id"]);
    const enterpriseId = rawEnterpriseId || (teamId.startsWith("E") ? teamId : undefined);
    const isEnterpriseOrg = teamId.startsWith("E") || data["is_enterprise_install"] === true;
    return {
      accountId: formatSlackAccountId(teamId, userId),
      teamId,
      teamName: asString(data["team"]) || teamId,
      userId,
      userName: asString(data["user"]) || userId,
      xoxcToken,
      dCookie,
      ...(enterpriseId !== undefined ? { enterpriseId } : {}),
      ...(isEnterpriseOrg ? { isEnterpriseOrg: true } : {}),
    };
  } catch {
    return undefined;
  }
}

async function resolveSlackSenderName(args: {
  readonly session: SlackWorkspaceSession;
  readonly msg: Record<string, unknown>;
  readonly userId: string;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<string> {
  const explicitName = asString(args.msg["username"]);
  if (explicitName.length > 0) return explicitName;
  if (args.userId === "slack-bot") return "Slack";
  return resolveSlackUserName(args.session, args.userId, args.deps, args.workspaceTeamId);
}

async function parseSlackMessageRow(args: {
  readonly session: SlackWorkspaceSession;
  readonly raw: unknown;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<ParsedSlackMessage | undefined> {
  const msg = asRecord(args.raw);
  const ts = asString(msg["ts"]);
  const text = asString(msg["text"]);
  if (ts.length === 0 || text.length === 0) return undefined;
  const userId = asString(msg["user"]) || asString(msg["bot_id"]) || "slack-bot";
  const senderName = await resolveSlackSenderName({
    session: args.session,
    msg,
    userId,
    workspaceTeamId: args.workspaceTeamId,
    deps: args.deps,
  });
  const visual = buildSenderVisual(senderName);
  const seconds = Number(ts.split(".")[0] ?? "0");
  const threadTs = asString(msg["thread_ts"]);
  const replyCount = Number(msg["reply_count"] ?? 0) || 0;
  return {
    externalId: ts,
    parentExternalId: threadTs.length > 0 && threadTs !== ts ? threadTs : undefined,
    senderSubjectId: userId,
    senderName,
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now(),
    bodyText: text,
    isMention: text.includes(`<@${args.session.userId}>`),
    replyCount,
  };
}

/** Fetches recent messages from one Slack channel or DM. */
export async function fetchSlackHistory(
  session: SlackWorkspaceSession,
  channelId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<ReadonlyArray<ParsedSlackMessage>> {
  const data = await slackPostForWorkspace({
    method: "conversations.history",
    session,
    params: { channel: channelId, limit: "30" },
    workspaceTeamId,
    deps,
  });
  const list = Array.isArray(data["messages"]) ? data["messages"] : [];
  const results: Array<ParsedSlackMessage> = [];
  for (const raw of list) {
    const parsed = await parseSlackMessageRow({ session, raw, workspaceTeamId, deps });
    if (parsed !== undefined) results.push(parsed);
  }
  return results;
}

/** Fetches thread replies for a Slack root message via `conversations.replies`. */
export async function fetchSlackThreadReplies(
  args: {
    readonly session: SlackWorkspaceSession;
    readonly channelId: string;
    readonly threadTs: string;
    readonly workspaceTeamId?: string | undefined;
  },
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<ParsedSlackMessage>> {
  const data = await slackPostForWorkspace({
    method: "conversations.replies",
    session: args.session,
    params: { channel: args.channelId, ts: args.threadTs, limit: "30" },
    workspaceTeamId: args.workspaceTeamId,
    deps,
  });
  const list = Array.isArray(data["messages"]) ? data["messages"] : [];
  const results: Array<ParsedSlackMessage> = [];
  for (const raw of list) {
    const parsed = await parseSlackMessageRow({
      session: args.session,
      raw,
      workspaceTeamId: args.workspaceTeamId,
      deps,
    });
    if (parsed !== undefined && parsed.externalId !== args.threadTs) {
      results.push({ ...parsed, parentExternalId: args.threadTs });
    }
  }
  return results;
}
