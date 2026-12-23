import type { ParsedChatMessage } from "../chatMessage.ts";
import { classifyChatProblem } from "../chatProblem.ts";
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

const MAX_REPLY_PAGES = 10;

/** Messages from one Slack request and the moment from which none are left out. */
export interface SlackMessagePage {
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly completeFromMs: number;
}

function formatSlackAccountId(teamId: string, userId: string): string {
  return `slack:${teamId}:${userId}`;
}

function parseSlackSession(
  data: Record<string, unknown>,
  credentials: { readonly xoxcToken: string; readonly dCookie: string },
): SlackWorkspaceSession | undefined {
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
    ...credentials,
    ...(enterpriseId !== undefined ? { enterpriseId } : {}),
    ...(isEnterpriseOrg ? { isEnterpriseOrg: true } : {}),
  };
}

/**
 * Validates an in-memory `xoxc-` token + `d` cookie pair via `auth.test`. Returns nothing when
 * Slack rejects the pair and throws when Slack gave no answer.
 */
export async function slackAuthTest(
  xoxcToken: string,
  dCookie: string,
  deps?: SlackApiDeps,
): Promise<SlackWorkspaceSession | undefined> {
  const credentials = { xoxcToken, dCookie };
  try {
    return parseSlackSession(await slackPostForm("auth.test", credentials, {}, deps), credentials);
  } catch (err) {
    const problem = classifyChatProblem(err);
    if (problem === "unreachable" || problem === "rate_limited") throw err;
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

/** Fetches the newest messages of one Slack channel or DM, or those before a message. */
export async function fetchSlackHistory(
  args: {
    readonly session: SlackWorkspaceSession;
    readonly channelId: string;
    readonly beforeTs?: string | undefined;
    readonly workspaceTeamId?: string | undefined;
  },
  deps?: SlackApiDeps,
): Promise<SlackMessagePage> {
  const { session, channelId, beforeTs, workspaceTeamId } = args;
  const data = await slackPostForWorkspace({
    method: "conversations.history",
    session,
    params: {
      channel: channelId,
      limit: "50",
      ...(beforeTs !== undefined ? { latest: beforeTs } : {}),
    },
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
  const messages: Array<ParsedChatMessage> = [];
  let cursor = "";
  for (let page = 0; page < MAX_REPLY_PAGES; page += 1) {
    const data = await slackPostForWorkspace({
      method: "conversations.replies",
      session: args.session,
      params: {
        channel: args.channelId,
        ts: args.threadTs,
        limit: "200",
        ...(cursor.length > 0 ? { cursor } : {}),
      },
      workspaceTeamId: args.workspaceTeamId,
      deps,
    });
    messages.push(...(await parseSlackMessagePage(data, { ...args, deps })).messages);
    cursor = asString(asRecord(data["response_metadata"])["next_cursor"]);
    if (cursor.length === 0) break;
  }
  const replies = messages.filter((message) => message.externalId !== args.threadTs);
  return {
    messages: replies.map((reply) => ({ ...reply, parentExternalId: args.threadTs })),
    completeFromMs: cursor.length === 0 ? 0 : Infinity,
  };
}
