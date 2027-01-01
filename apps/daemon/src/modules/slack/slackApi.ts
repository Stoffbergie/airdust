// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { ParsedChatMessage } from "../chat/messages/chatMessage.ts";
import { slackTsToMs } from "../chat/slackTime.ts";
import { classifyChatProblem } from "../chat/sync/chatProblem.ts";
import { parseSlackMessage, toSlackTs } from "./messages/slackMessage.ts";
import { isSlackApiError } from "./slackApiError.ts";
import {
  clearSlackDirectory,
  discoverSlackEnterpriseTeamIds,
  type ParsedSlackConversation,
  readDiscoveredSlackTeamIds,
  readSlackDirectory,
  type SlackDirectory,
} from "./slackConversations.ts";
import {
  asRecord,
  asString,
  clearSlackApiCaches,
  isEnterpriseOrgSession,
  isSlackWorkspaceId,
  isTrustedSlackUrl,
  SLACK_TEAM_SCOPE_RETRY_CODES,
  type SlackApiDeps,
  slackPostForm,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { noteSlackHuddles } from "./slackHuddles.ts";

export {
  clearSlackApiCaches,
  clearSlackDirectory,
  isEnterpriseOrgSession,
  isTrustedSlackUrl,
  type ParsedSlackConversation,
  readSlackDirectory,
  type SlackApiDeps,
  type SlackDirectory,
  type SlackWorkspaceSession,
  toSlackTs,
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
  /** Whether a huddle started, changed or stopped waiting for the person. */
  readonly hasCallNews?: boolean;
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
  const hasCallNews = noteSlackHuddles(data["messages"], { session, channelId, workspaceTeamId });
  const page = await parseSlackMessagePage(data, { session, workspaceTeamId, deps });
  return { ...page, hasCallNews };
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

const recentlyOpened = new Map<string, Map<string, number>>();

/** Records a newly opened DM so a stale directory fetch cannot hide it before Slack lists it. */
function noteOpenedSlackConversation(session: SlackWorkspaceSession, externalId: string): void {
  const map = recentlyOpened.get(session.accountId) ?? new Map<string, number>();
  map.set(externalId, Date.now());
  recentlyOpened.set(session.accountId, map);
}

/** Returns recently opened Slack DM IDs not yet reflected in this directory fetch. */
export function readProtectedSlackExternalIds(
  session: SlackWorkspaceSession,
  conversations: ReadonlyArray<{ readonly externalId: string }>,
  fetchedAtMs: number,
  ttlMs = 10 * 60_000,
): ReadonlyArray<string> {
  const map = recentlyOpened.get(session.accountId);
  if (map === undefined || map.size === 0) return [];
  const listedIds = new Set(conversations.map((conv) => conv.externalId));
  const protectedIds: Array<string> = [];
  for (const [id, openedAtMs] of map) {
    if (fetchedAtMs - openedAtMs >= ttlMs || (listedIds.has(id) && fetchedAtMs >= openedAtMs)) {
      map.delete(id);
    } else {
      protectedIds.push(id);
    }
  }
  if (map.size === 0) recentlyOpened.delete(session.accountId);
  return protectedIds;
}

async function collectSlackTeamCandidates(
  session: SlackWorkspaceSession,
  hintTeamId: string | undefined,
  extraTeamIds: ReadonlyArray<string> | undefined,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<string | undefined>> {
  if (!isEnterpriseOrgSession(session)) return [undefined];
  const cached = readDiscoveredSlackTeamIds(session.accountId);
  const discovered =
    cached.length > 0 ? cached : await discoverSlackEnterpriseTeamIds(session, deps);
  const ids = [
    hintTeamId,
    ...(session.enterpriseTeamIds ?? []),
    ...(extraTeamIds ?? []),
    ...discovered,
  ].filter((id): id is string => id !== undefined && id.length > 0);
  const unique = [...new Set(ids)];
  return unique.length > 0 ? [...unique, undefined] : [undefined];
}

async function postOpenSlackConversation(
  session: SlackWorkspaceSession,
  users: string,
  scopedId: string | undefined,
  deps?: SlackApiDeps,
): Promise<{ readonly externalId: string; readonly workspaceTeamId?: string | undefined }> {
  const params =
    scopedId !== undefined
      ? { users, return_im: "true", team_id: scopedId }
      : { users, return_im: "true" };
  const data = await slackPostForm("conversations.open", session, params, deps);
  const externalId = asString(asRecord(data["channel"])["id"]);
  if (externalId.length === 0) throw new Error("Slack did not return a conversation.");
  noteOpenedSlackConversation(session, externalId);
  return { externalId, ...(scopedId !== undefined && { workspaceTeamId: scopedId }) };
}

/** Opens an existing Slack 1:1 or group DM with these user IDs, or creates one. */
export async function openSlackConversation(
  session: SlackWorkspaceSession,
  personIds: ReadonlyArray<string>,
  deps?: SlackApiDeps,
  options?: {
    readonly workspaceTeamId?: string | undefined;
    readonly extraTeamIds?: ReadonlyArray<string> | undefined;
    readonly beforeAttempt?: (() => void) | undefined;
  },
): Promise<{ readonly externalId: string; readonly workspaceTeamId?: string | undefined }> {
  const users = [...new Set(personIds.map((id) => id.trim().toUpperCase()).filter(Boolean))].join(
    ",",
  );
  if (users.length === 0) throw new KnownFailure("Choose at least one person.");
  const attempts = await collectSlackTeamCandidates(
    session,
    options?.workspaceTeamId,
    options?.extraTeamIds,
    deps,
  );
  let lastError: unknown;
  for (const teamId of attempts) {
    options?.beforeAttempt?.();
    const scopedId = teamId !== undefined && isSlackWorkspaceId(teamId) ? teamId : undefined;
    try {
      return await postOpenSlackConversation(session, users, scopedId, deps);
    } catch (err) {
      lastError = err;
      const canRetry =
        scopedId !== undefined &&
        isSlackApiError(err) &&
        SLACK_TEAM_SCOPE_RETRY_CODES.has(err.code);
      if (!canRetry) throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Slack did not return a conversation.");
}
