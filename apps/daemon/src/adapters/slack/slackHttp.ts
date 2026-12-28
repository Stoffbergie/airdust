// @effect-diagnostics globalFetch:off globalDate:off
import * as Schema from "effect/Schema";

import { UNNAMED_CHAT } from "../../store/unnamedChat.ts";
import { UNNAMED_PERSON } from "../chatMessage.ts";
import { parseRetryAfterMs } from "../httpRetryAfter.ts";
import { asRecord, asRecords, asString } from "../jsonValue.ts";
import { noteSlackTime } from "./slackClock.ts";
import { slackPictureUrls } from "./slackPictureUrls.ts";
import { slackUserGroupCache } from "./slackUserGroupCache.ts";

export { asRecord, asRecords, asString };

const SLACK_API_BASE = "https://slack.com/api";
const REQUEST_TIMEOUT_MS = 15_000;
const LIMITED_PAUSE_MS = 30_000;
const FAILED_PERSON_PAUSE_MS = 5 * 60_000;
/** Slack's answers that say nothing about what was asked for. */
const NO_ANSWER_CODES =
  /^(?:ratelimited|http_|fatal_error|internal_error|request_timeout|service_unavailable|team_added_to_org|account_inactive|invalid_auth|not_authed|token_)/;

/** Memory-only authenticated Slack Desktop workspace session (never persisted to disk or SQLite). */
export interface SlackWorkspaceSession {
  readonly accountId: string;
  readonly teamId: string;
  readonly teamName: string;
  /** What stands before `.slack.com` in the address of the workspace. */
  readonly domain?: string | undefined;
  readonly userId: string;
  readonly userName: string;
  readonly xoxcToken: string;
  readonly dCookie: string;
  readonly enterpriseId?: string | undefined;
  readonly isEnterpriseOrg?: boolean | undefined;
  readonly enterpriseTeamIds?: ReadonlyArray<string> | undefined;
}

/** Injectable fetch dependency for testing Slack pinned-host and redirect enforcement. */
export interface SlackApiDeps {
  readonly fetchImpl?: typeof fetch | undefined;
  /** The name last stored for someone, used while Slack cannot say. */
  readonly storedUserName?: ((userId: string) => string | undefined) | undefined;
  /** The address of the picture an app gave a stored message, by the sender id made for it. */
  readonly storedPictureUrl?: ((senderId: string) => string | undefined) | undefined;
}

const userNameCache = new Map<string, string>();
const groupNameCache = new Map<string, string>();
const channelNameCache = new Map<string, string>();
/** Until when a whole workspace or one person is not looked up again. */
const namingPausedUntilMs = new Map<string, number>();

/** Clears cached Slack user, group and channel names, and the groups people are in. */
export function clearSlackApiCaches(): void {
  userNameCache.clear();
  groupNameCache.clear();
  channelNameCache.clear();
  slackPictureUrls.clear();
  Object.values(slackUserGroupCache).forEach((known) => known.clear());
}

/** Stores a resolved Slack user display name in the in-memory cache. */
export function cacheSlackUserName(teamId: string, userId: string, displayName: string): void {
  if (userId.length > 0 && displayName.length > 0) {
    userNameCache.set(`${teamId}:${userId}`, displayName);
  }
}

/** Remembers a Slack channel's name so messages that link to it can show it. */
export function cacheSlackChannelName(teamId: string, channelId: string, name: string): void {
  channelNameCache.set(`${teamId}:${channelId}`, name);
}

/** Reads a remembered Slack channel name. */
export function readSlackChannelName(teamId: string, channelId: string): string | undefined {
  return channelNameCache.get(`${teamId}:${channelId}`);
}

/** Reports whether a validated Slack session targets an Enterprise Grid organization (`E...`). */
export function isEnterpriseOrgSession(session: SlackWorkspaceSession): boolean {
  return session.teamId.startsWith("E") || session.isEnterpriseOrg === true;
}

/** Reports whether an identifier is a Slack workspace ID (`T...`). */
export function isSlackWorkspaceId(value: string): boolean {
  return value.startsWith("T") && value.length > 1;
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

/** Typed Slack Web API error carrying the machine-readable Slack `error` code. */
export class SlackApiError extends Schema.TaggedError<SlackApiError>()("SlackApiError", {
  method: Schema.String,
  code: Schema.String,
  retryAfterMs: Schema.optional(Schema.Number),
}) {
  override get message(): string {
    return `Slack ${this.method} failed (${this.code}).`;
  }
}

/** Hoisted schema guard for `SlackApiError`. */
export const isSlackApiError = Schema.is(SlackApiError);

/** Whether a failed request says nothing about what was asked, so that asking later can help. */
export function isWithoutSlackAnswer(err: unknown): boolean {
  return !isSlackApiError(err) || NO_ANSWER_CODES.test(err.code);
}

/**
 * Slack API error codes where retrying an Enterprise Grid `team_id`-scoped request unscoped is
 * safe.
 */
export const SLACK_TEAM_SCOPE_RETRY_CODES: ReadonlySet<string> = new Set([
  "missing_argument",
  "invalid_arguments",
  "channel_not_found",
  "team_not_found",
  "user_not_found",
]);

/** Resolves the target workspace `T...` ID to pass as `team_id` for an Enterprise Grid org session. */
export function resolveSlackTeamScope(
  session: SlackWorkspaceSession,
  workspaceTeamId?: string,
): string | undefined {
  if (!isEnterpriseOrgSession(session)) return undefined;
  if (workspaceTeamId !== undefined && isSlackWorkspaceId(workspaceTeamId)) {
    return workspaceTeamId;
  }
  return session.enterpriseTeamIds?.find(isSlackWorkspaceId);
}

/** Sends a form-encoded POST request to a Slack Web API method with strict host/redirect checks. */
export async function slackPostForm(
  method: string,
  auth: { readonly xoxcToken: string; readonly dCookie: string },
  params: Record<string, string>,
  deps?: SlackApiDeps,
): Promise<Record<string, unknown>> {
  const url = `${SLACK_API_BASE}/${encodeURIComponent(method)}`;
  if (!isTrustedSlackUrl(url)) {
    throw new Error("Refused untrusted Slack API URL.");
  }
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${auth.xoxcToken}`,
      Cookie: `d=${auth.dCookie}`,
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    body: new URLSearchParams(params).toString(),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  noteSlackTime(response);
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new Error("Refused redirect from Slack API endpoint.");
  }
  if (response.status === 429) {
    throw new SlackApiError({
      method,
      code: "ratelimited",
      retryAfterMs: parseRetryAfterMs(response),
    });
  }
  if (!response.ok) {
    throw new SlackApiError({ method, code: `http_${String(response.status)}` });
  }
  const data = asRecord(await response.json());
  if (data["ok"] !== true) {
    const errCode = asString(data["error"]) || "slack_api_error";
    throw new SlackApiError({ method, code: errCode });
  }
  return data;
}

/**
 * Sends a Slack Web API request, passing `team_id` on Enterprise Grid with a safe unscoped
 * fallback.
 */
export async function slackPostForWorkspace(args: {
  readonly method: string;
  readonly session: SlackWorkspaceSession;
  readonly params: Record<string, string>;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
  /** Throws when the request must not be sent any more. */
  readonly beforeAttempt?: (() => void) | undefined;
}): Promise<Record<string, unknown>> {
  const targetTeamId = resolveSlackTeamScope(args.session, args.workspaceTeamId);
  args.beforeAttempt?.();
  if (targetTeamId === undefined) {
    return slackPostForm(args.method, args.session, args.params, args.deps);
  }
  try {
    return await slackPostForm(
      args.method,
      args.session,
      { ...args.params, team_id: targetTeamId },
      args.deps,
    );
  } catch (err) {
    if (!(isSlackApiError(err) && SLACK_TEAM_SCOPE_RETRY_CODES.has(err.code))) {
      throw err;
    }
    args.beforeAttempt?.();
    return slackPostForm(args.method, args.session, args.params, args.deps);
  }
}

/** Reads a remembered Slack user name. */
export function readSlackUserName(teamId: string, userId: string): string | undefined {
  return userNameCache.get(`${teamId}:${userId}`);
}

/** Reports whether to wait before looking up more names in a workspace, or this one person. */
export function isSlackNamingPaused(session: SlackWorkspaceSession, personKey = ""): boolean {
  const untilMs = [session.teamId, personKey].map((key) => namingPausedUntilMs.get(key) ?? 0);
  return Date.now() < Math.max(...untilMs);
}

/** Leaves one person alone for a while, or the whole workspace when Slack asked for that. */
export function pauseSlackNaming(
  session: SlackWorkspaceSession,
  err: unknown,
  personKey: string,
): void {
  const isLimited = isSlackApiError(err) && err.code === "ratelimited";
  const waitMs = isLimited ? (err.retryAfterMs ?? LIMITED_PAUSE_MS) : FAILED_PERSON_PAUSE_MS;
  const key = isLimited ? session.teamId : personKey;
  const untilMs = Math.max(namingPausedUntilMs.get(key) ?? 0, Date.now() + waitMs);
  namingPausedUntilMs.set(key, untilMs);
}

/** Reads where someone's picture is. Slack's standard ones only say something about an app. */
function readPictureUrl(user: Record<string, unknown>): string {
  const url = asString(asRecord(user["profile"])["image_72"]);
  const isStandard = URL.parse(url)?.host === "a.slack-edge.com";
  return isStandard && user["is_bot"] !== true ? "" : url;
}

/** Asks Slack who someone is and where their picture is. */
export async function requestSlackUser(
  session: SlackWorkspaceSession,
  userId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<{ readonly name: string; readonly pictureUrl: string; readonly user: unknown }> {
  const method = "users.info";
  const limitedForMs = (namingPausedUntilMs.get(session.teamId) ?? 0) - Date.now();
  if (limitedForMs > 0) {
    throw new SlackApiError({ method, code: "ratelimited", retryAfterMs: limitedForMs });
  }
  const { user } = await slackPostForWorkspace({
    method,
    session,
    params: { user: userId },
    workspaceTeamId,
    deps,
  }).catch((err: unknown) => {
    if (isSlackApiError(err) && err.code === "ratelimited") {
      pauseSlackNaming(session, err, session.teamId);
    }
    throw err;
  });
  const pictureUrl = readPictureUrl(asRecord(user));
  return { name: readSlackPersonName(user) || UNNAMED_PERSON, pictureUrl, user };
}

/** Reads the name Slack shows for someone, or nothing when it sent none. */
export function readSlackPersonName(rawUser: unknown): string {
  const user = asRecord(rawUser);
  const profile = asRecord(user["profile"]);
  return (
    asString(profile["display_name"]) ||
    asString(profile["real_name"]) ||
    asString(user["real_name"]) ||
    asString(user["name"])
  );
}

/** Finds and caches a Slack user's display name. Returns nothing when Slack cannot say yet. */
export async function resolveSlackUserName(
  session: SlackWorkspaceSession,
  userId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<string | undefined> {
  const key = `${session.teamId}:${userId}`;
  const cached = userNameCache.get(key);
  if (cached !== undefined) return cached;
  if (isSlackNamingPaused(session, key)) return deps?.storedUserName?.(userId);
  try {
    const { name, pictureUrl } = await requestSlackUser(session, userId, deps, workspaceTeamId);
    userNameCache.set(key, name);
    slackPictureUrls.set(key, pictureUrl);
    return name;
  } catch (err) {
    const stored = deps?.storedUserName?.(userId);
    if (isWithoutSlackAnswer(err)) {
      pauseSlackNaming(session, err, key);
      return stored;
    }
    userNameCache.set(key, stored ?? UNNAMED_PERSON);
    return stored ?? UNNAMED_PERSON;
  }
}

/** Reads the handles in a Slack group DM's own name (`mpdm-a--b--c-1`). */
export function readSlackGroupHandles(session: SlackWorkspaceSession, rawName: string): string {
  const handles = rawName
    .replace(/^mpdm-/, "")
    .replace(/-\d+$/, "")
    .split("--");
  return handles.filter((handle) => handle !== session.userName).join(", ") || UNNAMED_CHAT.group;
}

/** Resolves a Slack group DM to the names of the other people in it, once all are known. */
export async function resolveSlackGroupName(args: {
  readonly session: SlackWorkspaceSession;
  readonly channelId: string;
  readonly workspaceTeamId?: string | undefined;
  readonly deps?: SlackApiDeps | undefined;
}): Promise<string | undefined> {
  const { session, channelId, workspaceTeamId, deps } = args;
  const key = `${session.accountId}:${channelId}`;
  const cached = groupNameCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const data = await slackPostForWorkspace({
      method: "conversations.members",
      session,
      params: { channel: channelId, limit: "20" },
      workspaceTeamId,
      deps,
    });
    const memberIds = Array.isArray(data["members"]) ? data["members"].map(asString) : [];
    const names: Array<string> = [];
    for (const userId of memberIds) {
      if (userId === session.userId) continue;
      const name = await resolveSlackUserName(session, userId, deps, workspaceTeamId);
      if (name === undefined || name === UNNAMED_PERSON) return undefined;
      names.push(name);
    }
    if (names.length === 0) return undefined;
    const groupName = names.join(", ");
    groupNameCache.set(key, groupName);
    return groupName;
  } catch (err) {
    pauseSlackNaming(session, err, key);
    return undefined;
  }
}
