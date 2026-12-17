// @effect-diagnostics globalFetch:off globalDate:off
import type { AvatarTint } from "@airdust/contracts";

import { buildSenderVisual } from "../teams/teamsParser.ts";

const SLACK_API_BASE = "https://slack.com/api";
const REQUEST_TIMEOUT_MS = 15_000;

/** Memory-only authenticated Slack Desktop workspace session (never persisted to disk or SQLite). */
export interface SlackWorkspaceSession {
  readonly accountId: string;
  readonly teamId: string;
  readonly teamName: string;
  readonly userId: string;
  readonly userName: string;
  readonly xoxcToken: string;
  readonly dCookie: string;
}

/** Parsed Slack channel or direct message container. */
export interface ParsedSlackConversation {
  readonly externalId: string;
  readonly kind: "channel" | "dm";
  readonly name: string;
  readonly topic: string;
  readonly memberCount: number;
  readonly dmUserId?: string | undefined;
}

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

/** Injectable fetch dependency for testing Slack pinned-host and redirect enforcement. */
export interface SlackApiDeps {
  readonly fetchImpl?: typeof fetch | undefined;
}

const userNameCache = new Map<string, string>();

/** Clears cached Slack user display names. */
export function clearSlackApiCaches(): void {
  userNameCache.clear();
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Validates that a Slack API URL uses HTTPS on `slack.com` or `*.slack.com` with no credentials. */
export function isTrustedSlackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username.length > 0 || parsed.password.length > 0) return false;
    if (parsed.port.length > 0 && parsed.port !== "443") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "slack.com" || host.endsWith(".slack.com");
  } catch {
    return false;
  }
}

function formatSlackAccountId(teamId: string, userId: string): string {
  return `slack:${teamId}:${userId}`;
}

async function slackPostForm(
  method: string,
  auth: { readonly xoxcToken: string; readonly dCookie: string },
  params: Record<string, string>,
  deps?: SlackApiDeps,
): Promise<Record<string, unknown>> {
  const url = `${SLACK_API_BASE}/${encodeURIComponent(method)}`;
  if (!isTrustedSlackUrl(url)) {
    throw new Error("Refused untrusted Slack API URL.");
  }
  const body = new URLSearchParams(params);
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${auth.xoxcToken}`,
      Cookie: `d=${auth.dCookie}`,
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    body: body.toString(),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new Error("Refused redirect from Slack API endpoint.");
  }
  if (!response.ok) {
    throw new Error(`Slack ${method} failed with HTTP ${String(response.status)}.`);
  }
  const data = asRecord(await response.json());
  if (data["ok"] !== true) {
    const errCode = asString(data["error"]) || "slack_api_error";
    throw new Error(`Slack ${method} failed (${errCode}).`);
  }
  return data;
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
    return {
      accountId: formatSlackAccountId(teamId, userId),
      teamId,
      teamName: asString(data["team"]) || teamId,
      userId,
      userName: asString(data["user"]) || userId,
      xoxcToken,
      dCookie,
    };
  } catch {
    return undefined;
  }
}

async function resolveSlackUserName(
  session: SlackWorkspaceSession,
  userId: string,
  deps?: SlackApiDeps,
): Promise<string> {
  const key = `${session.teamId}:${userId}`;
  const cached = userNameCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const data = await slackPostForm("users.info", session, { user: userId }, deps);
    const user = asRecord(data["user"]);
    const profile = asRecord(user["profile"]);
    const name =
      asString(profile["display_name"]) ||
      asString(profile["real_name"]) ||
      asString(user["name"]) ||
      userId;
    userNameCache.set(key, name);
    return name;
  } catch {
    return userId;
  }
}

async function resolveSlackConvName(args: {
  readonly session: SlackWorkspaceSession;
  readonly id: string;
  readonly rawName: string;
  readonly isIm: boolean;
  readonly dmUserId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<string> {
  if (!args.isIm) return args.rawName || args.id;
  if (args.dmUserId === undefined) return "Direct message";
  return resolveSlackUserName(args.session, args.dmUserId, args.deps);
}

async function parseSlackConversationRow(
  session: SlackWorkspaceSession,
  raw: unknown,
  deps?: SlackApiDeps,
): Promise<ParsedSlackConversation | undefined> {
  const ch = asRecord(raw);
  const id = asString(ch["id"]);
  if (id.length === 0) return undefined;
  const isIm = ch["is_im"] === true;
  const dmUserId = isIm ? asString(ch["user"]) || undefined : undefined;
  const name = await resolveSlackConvName({
    session,
    id,
    rawName: asString(ch["name"]),
    isIm,
    dmUserId,
    deps,
  });
  const topic =
    asString(asRecord(ch["topic"])["value"]) || asString(asRecord(ch["purpose"])["value"]);
  return {
    externalId: id,
    kind: isIm || ch["is_mpim"] === true ? "dm" : "channel",
    name,
    topic,
    memberCount: Number(ch["num_members"] ?? (isIm ? 2 : 0)) || 0,
    dmUserId,
  };
}

/** Lists Slack channels and DMs accessible to one authenticated workspace session. */
export async function fetchSlackConversations(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<ParsedSlackConversation>> {
  const data = await slackPostForm(
    "users.conversations",
    session,
    { types: "public_channel,private_channel,im,mpim", exclude_archived: "true", limit: "60" },
    deps,
  );
  const channels = Array.isArray(data["channels"]) ? data["channels"] : [];
  const results: Array<ParsedSlackConversation> = [];
  for (const raw of channels) {
    const parsed = await parseSlackConversationRow(session, raw, deps);
    if (parsed !== undefined) results.push(parsed);
  }
  return results;
}

async function resolveSlackSenderName(
  session: SlackWorkspaceSession,
  msg: Record<string, unknown>,
  userId: string,
  deps?: SlackApiDeps,
): Promise<string> {
  const explicitName = asString(msg["username"]);
  if (explicitName.length > 0) return explicitName;
  if (userId === "slack-bot") return "Slack";
  return resolveSlackUserName(session, userId, deps);
}

async function parseSlackMessageRow(
  session: SlackWorkspaceSession,
  raw: unknown,
  deps?: SlackApiDeps,
): Promise<ParsedSlackMessage | undefined> {
  const msg = asRecord(raw);
  const ts = asString(msg["ts"]);
  const text = asString(msg["text"]);
  if (ts.length === 0 || text.length === 0) return undefined;
  const userId = asString(msg["user"]) || asString(msg["bot_id"]) || "slack-bot";
  const senderName = await resolveSlackSenderName(session, msg, userId, deps);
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
    isMention: text.includes(`<@${session.userId}>`),
    replyCount,
  };
}

/** Fetches recent messages from one Slack channel or DM. */
export async function fetchSlackHistory(
  session: SlackWorkspaceSession,
  channelId: string,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<ParsedSlackMessage>> {
  const data = await slackPostForm(
    "conversations.history",
    session,
    { channel: channelId, limit: "30" },
    deps,
  );
  const list = Array.isArray(data["messages"]) ? data["messages"] : [];
  const results: Array<ParsedSlackMessage> = [];
  for (const raw of list) {
    const parsed = await parseSlackMessageRow(session, raw, deps);
    if (parsed !== undefined) results.push(parsed);
  }
  return results;
}

/** Fetches thread replies for a Slack root message via `conversations.replies`. */
export async function fetchSlackThreadReplies(
  session: SlackWorkspaceSession,
  channelId: string,
  threadTs: string,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<ParsedSlackMessage>> {
  const data = await slackPostForm(
    "conversations.replies",
    session,
    { channel: channelId, ts: threadTs, limit: "30" },
    deps,
  );
  const list = Array.isArray(data["messages"]) ? data["messages"] : [];
  const results: Array<ParsedSlackMessage> = [];
  for (const raw of list) {
    const parsed = await parseSlackMessageRow(session, raw, deps);
    if (parsed !== undefined && parsed.externalId !== threadTs) {
      results.push({ ...parsed, parentExternalId: threadTs });
    }
  }
  return results;
}
