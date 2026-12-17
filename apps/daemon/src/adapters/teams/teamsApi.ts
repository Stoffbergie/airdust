// @effect-diagnostics globalFetch:off globalDate:off
import {
  parseTeamsConversations,
  parseTeamsMessage,
  type ParsedTeamsConversation,
  type ParsedTeamsMessage,
} from "./teamsParser.ts";
import { decodeJwtPayload, isTrustedTeamsUrl } from "./tokenCrypto.ts";
import { getUnlockedTeamsAuthToken, type TeamsTokenStoreDeps } from "./tokenStore.ts";

const AUTHZ_URL = "https://teams.microsoft.com/api/authsvc/v1.0/authz";
const DEFAULT_CHAT_SERVICE = "https://emea.ng.msg.teams.microsoft.com";
const REQUEST_TIMEOUT_MS = 15_000;

/** User-Agent header matching Teams desktop web requests. */
export const TEAMS_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** In-memory Teams Chat Service session bound strictly to one `(tenantId, oid)` identity. */
export interface TeamsAuthSession {
  readonly tenantId: string;
  readonly oid: string;
  readonly upn: string;
  readonly displayName: string;
  readonly selfMri: string;
  readonly skypeToken: string;
  readonly chatService: string;
  readonly expiresAtMs: number;
}

/** Injectable HTTP and token dependencies for testing Teams API isolation and redirect blocking. */
export interface TeamsApiDeps {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly tokenStoreDeps?: TeamsTokenStoreDeps | undefined;
  readonly nowMs?: (() => number) | undefined;
}

const sessionCache = new Map<string, TeamsAuthSession>();

/** Clears all in-memory Teams Chat Service sessions (e.g. on lock or daemon shutdown). */
export function clearTeamsApiSessions(): void {
  sessionCache.clear();
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Performs a pinned-host HTTPS fetch against Microsoft Teams endpoints with redirects refused. */
export async function pinnedTeamsFetch(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
): Promise<Response> {
  if (!isTrustedTeamsUrl(url)) {
    throw new Error("Refused untrusted Microsoft Teams endpoint URL.");
  }
  const response = await fetchImpl(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new Error("Refused redirect from Microsoft Teams endpoint.");
  }
  return response;
}

function assertSkypeTokenMatchesTenant(
  skypeToken: string,
  expectedTenantId: string,
  expectedOid: string,
): string {
  const payload = decodeJwtPayload(skypeToken);
  if (payload === null) {
    throw new Error("Teams authz returned a malformed session token.");
  }
  const tokenTid = asString(payload["tid"]);
  if (tokenTid.length > 0 && tokenTid !== expectedTenantId) {
    throw new Error("Teams authz session tenant mismatch.");
  }
  const skypeId = asString(payload["skypeid"]) || `orgid:${expectedOid}`;
  const lowerSkype = skypeId.toLowerCase();
  if (!lowerSkype.includes(expectedOid.toLowerCase())) {
    throw new Error("Teams authz session user identity mismatch.");
  }
  return skypeId.startsWith("8:") ? skypeId : `8:${skypeId}`;
}

function buildAuthSessionFromPayload(args: {
  readonly body: Record<string, unknown>;
  readonly tenantId: string;
  readonly oid: string;
  readonly upn: string;
  readonly displayName: string;
  readonly nowMs: number;
}): TeamsAuthSession {
  const tokens = asRecord(args.body["tokens"]);
  const skypeToken = asString(tokens["skypeToken"]);
  if (skypeToken.length === 0) {
    throw new Error("Teams authz response did not include a session token.");
  }
  const chatService =
    asString(asRecord(args.body["regionGtms"])["chatService"]) || DEFAULT_CHAT_SERVICE;
  if (!isTrustedTeamsUrl(chatService)) {
    throw new Error("Teams authz returned an untrusted chatService host.");
  }
  const selfMri = assertSkypeTokenMatchesTenant(skypeToken, args.tenantId, args.oid);
  const expiresIn = typeof tokens["expiresIn"] === "number" ? tokens["expiresIn"] : 3600;
  return {
    tenantId: args.tenantId,
    oid: args.oid,
    upn: args.upn,
    displayName: args.displayName,
    selfMri,
    skypeToken,
    chatService: chatService.replace(/\/+$/, ""),
    expiresAtMs: args.nowMs + Math.max(120, expiresIn) * 1000,
  };
}

/** Exchanges an in-memory Teams `authtoken` for a tenant-verified memory-only `skypeToken`. */
export async function ensureTeamsSession(
  tenantId: string,
  oid: string,
  deps?: TeamsApiDeps,
): Promise<TeamsAuthSession> {
  const cacheKey = `${tenantId}:${oid}`;
  const nowMs = deps?.nowMs?.() ?? Date.now();
  const cached = sessionCache.get(cacheKey);
  if (cached !== undefined && cached.expiresAtMs - nowMs > 60_000) {
    return cached;
  }
  const authToken = getUnlockedTeamsAuthToken(tenantId, oid, deps?.tokenStoreDeps);
  if (authToken === undefined) {
    throw new Error("Teams session is locked or expired for this tenant.");
  }
  const response = await pinnedTeamsFetch(
    AUTHZ_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken.token}`,
        "ms-teams-authz-type": "TokenRefresh",
        "User-Agent": TEAMS_USER_AGENT,
      },
    },
    deps?.fetchImpl ?? fetch,
  );
  if (!response.ok) {
    throw new Error(`Teams authz failed with HTTP ${String(response.status)}.`);
  }
  const session = buildAuthSessionFromPayload({
    body: asRecord(await response.json()),
    tenantId,
    oid,
    upn: authToken.upn ?? tenantId,
    displayName: authToken.displayName ?? authToken.upn ?? "You",
    nowMs,
  });
  sessionCache.set(cacheKey, session);
  return session;
}

/** Fetches active Teams conversations (channels and DMs) for one authenticated tenant session. */
export async function fetchTeamsConversations(
  session: TeamsAuthSession,
  deps?: TeamsApiDeps,
): Promise<ReadonlyArray<ParsedTeamsConversation>> {
  const url = `${session.chatService}/v1/users/ME/conversations?view=msnp24Equivalent&pageSize=60&startTime=0`;
  const response = await pinnedTeamsFetch(
    url,
    {
      method: "GET",
      headers: {
        Authentication: `skypetoken=${session.skypeToken}`,
        "User-Agent": TEAMS_USER_AGENT,
      },
    },
    deps?.fetchImpl ?? fetch,
  );
  if (!response.ok) {
    throw new Error(`Teams conversations fetch failed with HTTP ${String(response.status)}.`);
  }
  const data = asRecord(await response.json());
  const rawList = Array.isArray(data["conversations"]) ? data["conversations"] : [];
  return parseTeamsConversations(rawList, session.upn);
}

/** Fetches recent messages for a single Teams conversation id. */
export async function fetchTeamsMessages(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
): Promise<ReadonlyArray<ParsedTeamsMessage>> {
  const encodedId = encodeURIComponent(conversationId);
  const url = `${session.chatService}/v1/users/ME/conversations/${encodedId}/messages?view=msnp24Equivalent|supportsMessageProperties&pageSize=30&startTime=1`;
  const response = await pinnedTeamsFetch(
    url,
    {
      method: "GET",
      headers: {
        Authentication: `skypetoken=${session.skypeToken}`,
        "User-Agent": TEAMS_USER_AGENT,
      },
    },
    deps?.fetchImpl ?? fetch,
  );
  if (!response.ok) {
    throw new Error(`Teams messages fetch failed with HTTP ${String(response.status)}.`);
  }
  const data = asRecord(await response.json());
  const rawList = Array.isArray(data["messages"]) ? data["messages"] : [];
  const parsed: Array<ParsedTeamsMessage> = [];
  for (const item of rawList) {
    const msg = parseTeamsMessage(asRecord(item), session.selfMri);
    if (msg !== undefined) parsed.push(msg);
  }
  return parsed;
}
