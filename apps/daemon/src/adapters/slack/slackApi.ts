import type { ParsedChatMessage } from "../chatMessage.ts";
import { fetchSlackConversations, type ParsedSlackConversation } from "./slackConversations.ts";
import {
  asRecord,
  asString,
  clearSlackApiCaches,
  isTrustedSlackUrl,
  type SlackApiDeps,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { parseSlackMessage, slackTsToMs } from "./slackMessage.ts";

export {
  clearSlackApiCaches,
  fetchSlackConversations,
  isTrustedSlackUrl,
  type ParsedSlackConversation,
  type SlackApiDeps,
  type SlackWorkspaceSession,
};

/** Messages from one Slack request and the moment from which none are left out. */
export interface SlackMessagePage {
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly completeFromMs: number;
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

async function parseSlackMessagePage(
  data: Record<string, unknown>,
  args: {
    readonly session: SlackWorkspaceSession;
    readonly workspaceTeamId?: string | undefined;
    readonly deps?: SlackApiDeps | undefined;
  },
): Promise<SlackMessagePage> {
  const rows = Array.isArray(data["messages"]) ? data["messages"] : [];
  const messages: Array<ParsedChatMessage> = [];
  for (const raw of rows) {
    const parsed = await parseSlackMessage({ ...args, raw });
    if (parsed !== undefined) messages.push(parsed);
  }
  const times = rows.map((raw) => slackTsToMs(asString(asRecord(raw)["ts"])));
  return { messages, completeFromMs: data["has_more"] === true ? Math.min(...times) : 0 };
}

/** Fetches recent messages from one Slack channel or DM. */
export async function fetchSlackHistory(
  session: SlackWorkspaceSession,
  channelId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<SlackMessagePage> {
  const data = await slackPostForWorkspace({
    method: "conversations.history",
    session,
    params: { channel: channelId, limit: "50" },
    workspaceTeamId,
    deps,
  });
  return parseSlackMessagePage(data, { session, workspaceTeamId, deps });
}

/** Fetches the replies under a Slack root message via `conversations.replies`. */
export async function fetchSlackThreadReplies(
  args: {
    readonly session: SlackWorkspaceSession;
    readonly channelId: string;
    readonly threadTs: string;
    readonly workspaceTeamId?: string | undefined;
  },
  deps?: SlackApiDeps,
): Promise<SlackMessagePage> {
  const data = await slackPostForWorkspace({
    method: "conversations.replies",
    session: args.session,
    params: { channel: args.channelId, ts: args.threadTs, limit: "200" },
    workspaceTeamId: args.workspaceTeamId,
    deps,
  });
  const page = await parseSlackMessagePage(data, { ...args, deps });
  const replies = page.messages.filter((message) => message.externalId !== args.threadTs);
  return {
    messages: replies.map((reply) => ({ ...reply, parentExternalId: args.threadTs })),
    completeFromMs: data["has_more"] === true ? Infinity : 0,
  };
}
