// @effect-diagnostics globalFetch:off
import * as Schema from "effect/Schema";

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
  readonly enterpriseId?: string | undefined;
  readonly isEnterpriseOrg?: boolean | undefined;
  readonly enterpriseTeamIds?: ReadonlyArray<string> | undefined;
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

/** Stores a resolved Slack user display name in the in-memory cache. */
export function cacheSlackUserName(teamId: string, userId: string, displayName: string): void {
  if (userId.length > 0 && displayName.length > 0) {
    userNameCache.set(`${teamId}:${userId}`, displayName);
  }
}

/** Narrows an unknown JSON value to a plain string-keyed record. */
export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** Narrows an unknown JSON value to a trimmed string. */
export function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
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
}) {
  override get message(): string {
    return `Slack ${this.method} failed (${this.code}).`;
  }
}

/** Hoisted schema guard for `SlackApiError`. */
export const isSlackApiError = Schema.is(SlackApiError);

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
}): Promise<Record<string, unknown>> {
  const targetTeamId = resolveSlackTeamScope(args.session, args.workspaceTeamId);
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
    return slackPostForm(args.method, args.session, args.params, args.deps);
  }
}

/** Resolves and caches a Slack user's display name via `users.info`. */
export async function resolveSlackUserName(
  session: SlackWorkspaceSession,
  userId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<string> {
  const key = `${session.teamId}:${userId}`;
  const cached = userNameCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const data = await slackPostForWorkspace({
      method: "users.info",
      session,
      params: { user: userId },
      workspaceTeamId,
      deps,
    });
    const user = asRecord(data["user"]);
    const profile = asRecord(user["profile"]);
    const name =
      asString(profile["display_name"]) ||
      asString(profile["real_name"]) ||
      asString(user["real_name"]) ||
      asString(user["name"]) ||
      userId;
    userNameCache.set(key, name);
    return name;
  } catch {
    return userId;
  }
}
