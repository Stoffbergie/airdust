import type { ParsedChatMessage } from "../chatMessage.ts";
import { classifyChatProblem } from "../chatProblem.ts";
import {
  fetchSlackConversations,
  type ParsedSlackConversation,
  type SlackConversationList,
} from "./slackConversations.ts";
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
  type SlackConversationList,
  type SlackWorkspaceSession,
};

const MAX_REPLY_PAGES = 10;

/** Messages from one Slack request and the moment it went back to. */
export interface SlackMessagePage {
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly completeFromMs: number;
  /**
   * From when on a stored message that did not come along is deleted. Where more follow, or a free
   * workspace hides them, another one can share its millisecond with the oldest that came.
   */
  readonly checkedFromMs: number;
}

/** Part of a thread without gaps up to `readToTs`, which is its newest reply when `isEnd`. */
export interface SlackThreadPage extends SlackMessagePage {
  readonly completeToMs: number;
  readonly readToTs: string;
  readonly isEnd: boolean;
}

function formatSlackAccountId(teamId: string, userId: string): string {
  return `slack:${teamId}:${userId}`;
}

function readSlackDomain(rawUrl: string): string | undefined {
  if (!isTrustedSlackUrl(rawUrl)) return undefined;
  return new URL(rawUrl).hostname.replace(/\.?slack\.com$/, "") || undefined;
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
    domain: readSlackDomain(asString(data["url"])),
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
  const oldestMs = Math.min(...times);
  const hasMore = data["has_more"] === true;
  return {
    messages,
    completeFromMs: hasMore ? oldestMs : 0,
    checkedFromMs: hasMore || data["is_limited"] === true ? oldestMs + 1 : 0,
  };
}

/** Fetches the newest messages of one Slack channel or DM, or those before a message. */
export async function fetchSlackHistory(
  args: {
    readonly session: SlackWorkspaceSession;
    readonly channelId: string;
    readonly beforeTs?: string | undefined;
    readonly pageSize: number;
    readonly workspaceTeamId?: string | undefined;
  },
  deps?: SlackApiDeps,
): Promise<SlackMessagePage> {
  const { session, channelId, beforeTs, pageSize, workspaceTeamId } = args;
  const data = await slackPostForWorkspace({
    method: "conversations.history",
    session,
    params: {
      channel: channelId,
      limit: String(pageSize),
      ...(beforeTs !== undefined ? { latest: beforeTs } : {}),
    },
    workspaceTeamId,
    deps,
  });
  return parseSlackMessagePage(data, { session, workspaceTeamId, deps });
}

/** Fetches a Slack root message and its replies, or only those after `afterTs`, oldest first. */
export async function fetchSlackThreadReplies(
  args: {
    readonly session: SlackWorkspaceSession;
    readonly channelId: string;
    readonly threadTs: string;
    readonly afterTs?: string | undefined;
    readonly workspaceTeamId?: string | undefined;
  },
  deps?: SlackApiDeps,
): Promise<SlackThreadPage> {
  const { threadTs, afterTs } = args;
  const messages: Array<ParsedChatMessage> = [];
  let cursor = "";
  for (let page = 0; page < MAX_REPLY_PAGES; page += 1) {
    const data = await slackPostForWorkspace({
      method: "conversations.replies",
      session: args.session,
      params: {
        channel: args.channelId,
        ts: threadTs,
        limit: "200",
        ...(afterTs !== undefined ? { oldest: afterTs } : {}),
        ...(cursor.length > 0 ? { cursor } : {}),
      },
      workspaceTeamId: args.workspaceTeamId,
      deps,
    });
    messages.push(...(await parseSlackMessagePage(data, { ...args, deps })).messages);
    cursor = asString(asRecord(data["response_metadata"])["next_cursor"]);
    if (cursor.length === 0) break;
  }
  const lastTs = messages.at(-1)?.externalId ?? threadTs;
  const isEnd = cursor.length === 0;
  const fromMs = afterTs === undefined ? 0 : slackTsToMs(afterTs) + 1;
  const readToTs = afterTs !== undefined && Number(afterTs) > Number(lastTs) ? afterTs : lastTs;
  return {
    messages: messages.map((message) =>
      message.externalId === threadTs ? message : { ...message, parentExternalId: threadTs },
    ),
    completeFromMs: fromMs,
    checkedFromMs: fromMs,
    completeToMs: isEnd ? Infinity : slackTsToMs(readToTs),
    readToTs,
    isEnd,
  };
}

/** Opens an existing Slack 1:1 or group DM with these user IDs, or creates one. */
export async function openSlackConversation(
  session: SlackWorkspaceSession,
  personIds: ReadonlyArray<string>,
  deps?: SlackApiDeps,
): Promise<{ readonly externalId: string }> {
  const users = [...new Set(personIds.map((id) => id.trim().toUpperCase()).filter(Boolean))].join(
    ",",
  );
  if (users.length === 0) throw new Error("Choose at least one person.");
  const data = await slackPostForWorkspace({
    method: "conversations.open",
    session,
    params: { users, return_im: "true" },
    deps,
  });
  const externalId = asString(asRecord(data["channel"])["id"]);
  if (externalId.length === 0) throw new Error("Slack did not return a conversation.");
  return { externalId };
}
