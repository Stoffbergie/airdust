// @effect-diagnostics globalFetch:off globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { asRecord, asRecords, asString } from "../../formats/jsonValue.ts";
import type { ParsedChatMessage } from "../chat/messages/chatMessage.ts";
import {
  isDeletedTeamsMessage,
  parseTeamsMessage,
  readTeamsMessageId,
  readTeamsMessageMs,
} from "./messages/teamsParser.ts";
import { decodeJwtPayload, isTrustedTeamsUrl } from "./signIn/tokenCrypto.ts";
import {
  getUnlockedTeamsAuthToken,
  isTeamsSessionUnlocked,
  type TeamsTokenStoreDeps,
} from "./signIn/tokenStore.ts";
import { clearWithdrawnSignIns, noteWithdrawnSignIn } from "./signIn/withdrawnSignIns.ts";
import { parseTeamsConversations, type ParsedTeamsConversation } from "./teamsConversations.ts";
import { assertTeamsResponse, pinnedTeamsFetch, TeamsApiError } from "./teamsHttp.ts";
import { clearTeamsLists, readTeamsList } from "./teamsList.ts";

const TEAMS_ORIGIN = "https://teams.microsoft.com";
const AUTHZ_URL = "https://teams.microsoft.com/api/authsvc/v1.0/authz";
const DEFAULT_MEDIA_SERVICE = "https://api.asm.skype.com";
const DEFAULT_MIDDLE_TIER = "https://teams.microsoft.com/api/mt/emea";
const DEFAULT_PRESENCE_SERVICE = "https://presence.teams.microsoft.com";
const DEFAULT_CALL_SERVICE = "https://api.flightproxy.teams.microsoft.com/api/v2/epconv";
const DEFAULT_CHAT_SERVICE = "https://emea.ng.msg.teams.microsoft.com";
const MESSAGE_PAGE_SIZE = 50;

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
  /** Where Teams answers questions about people. */
  readonly middleTier: string;
  readonly presenceService: string;
  /** Where Teams keeps the pictures in messages. */
  readonly mediaService: string;
  /** Where Teams lets people into calls. */
  readonly callService: string;
  readonly region: string;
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
  clearWithdrawnSignIns();
  sessionCache.clear();
  clearTeamsLists();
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
  const services = asRecord(args.body["regionGtms"]);
  const chatService = asString(services["chatService"]) || DEFAULT_CHAT_SERVICE;
  const presenceService =
    asString(services["presenceUPS"]) ||
    asString(services["unifiedPresence"]) ||
    DEFAULT_PRESENCE_SERVICE;
  const mediaService = asString(services["ams"]) || DEFAULT_MEDIA_SERVICE;
  const middleTier = asString(services["middleTier"]) || DEFAULT_MIDDLE_TIER;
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
    middleTier: middleTier.replace(/\/+$/, ""),
    presenceService: presenceService.replace(/\/+$/, ""),
    mediaService: mediaService.replace(/\/+$/, ""),
    callService: asString(services["calling_conversationServiceUrl"]) || DEFAULT_CALL_SERVICE,
    region: asString(args.body["region"]),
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
  if (!isTeamsSessionUnlocked()) throw new KnownFailure("Teams is locked.");
  const authToken = getUnlockedTeamsAuthToken(tenantId, oid, deps?.tokenStoreDeps);
  if (authToken === undefined) {
    throw new TeamsApiError({ operation: "sign-in", status: 401 });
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
  noteWithdrawnSignIn(authToken.token, response);
  assertTeamsResponse("sign-in", response);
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

/** Drops one cached Teams session and fetches a fresh one after Teams rejected its token. */
export async function renewTeamsSession(
  session: TeamsAuthSession,
  deps?: TeamsApiDeps,
): Promise<TeamsAuthSession> {
  sessionCache.delete(`${session.tenantId}:${session.oid}`);
  return ensureTeamsSession(session.tenantId, session.oid, deps);
}

interface TeamsRequest {
  readonly operation: string;
  readonly url: string;
  readonly method?: "GET" | "PUT" | "DELETE" | "POST" | undefined;
  readonly body?: Record<string, unknown> | ReadonlyArray<unknown> | undefined;
  /**
   * How to sign in when it is not the chat service that is asked. The people service wants the
   * Teams sign-in itself next to the chat token, and pictures want it the way a browser sends it.
   * Files in messages want the chat token in two other places.
   */
  readonly signIn?: "people" | "picture" | "file" | undefined;
  /** The wanted part of a file. One past its end comes back as Teams answers it. */
  readonly range?: string | undefined;
  /** Ends the request. Without it a request ends by itself when it takes too long. */
  readonly signal?: AbortSignal | undefined;
  /** Runs right before every attempt, and keeps it from going out by throwing. */
  readonly beforeAttempt?: (() => void) | undefined;
  /** Runs when Teams did nothing with an attempt and wants a new sign-in first. */
  readonly onTurnedDown?: (() => void) | undefined;
}

function buildSignInHeaders(
  { tenantId, oid, skypeToken }: TeamsAuthSession,
  signIn: TeamsRequest["signIn"],
  deps?: TeamsApiDeps,
): Record<string, string> {
  if (signIn === undefined) return { Authentication: `skypetoken=${skypeToken}` };
  if (signIn === "file") {
    return {
      Authorization: `skype_token ${skypeToken}`,
      Cookie: `skypetoken_asm=${skypeToken}`,
      "Accept-Encoding": "identity",
    };
  }
  const authToken = getUnlockedTeamsAuthToken(tenantId, oid, deps?.tokenStoreDeps);
  if (authToken === undefined) throw new TeamsApiError({ operation: "sign-in", status: 401 });
  if (signIn === "people") {
    return { Authorization: `Bearer ${authToken.token}`, "X-Skypetoken": skypeToken };
  }
  const cookie = encodeURIComponent(`Bearer=${authToken.token}&Origin=${TEAMS_ORIGIN}`);
  return { Cookie: `authtoken=${cookie}`, Referer: `${TEAMS_ORIGIN}/` };
}

/**
 * Sends a request to a Teams tenant, renewing its session once when Teams asks for that. Pictures
 * do not use the chat token, so a new one would not help there.
 */
export async function requestTeams(
  session: TeamsAuthSession,
  request: TeamsRequest,
  deps?: TeamsApiDeps,
): Promise<Response> {
  const send = (current: TeamsAuthSession) => {
    request.beforeAttempt?.();
    return pinnedTeamsFetch(
      request.url,
      {
        method: request.method ?? "GET",
        headers: {
          ...buildSignInHeaders(current, request.signIn, deps),
          "User-Agent": TEAMS_USER_AGENT,
          ...(request.body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(request.range !== undefined ? { Range: request.range } : {}),
        },
        ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
        ...(request.signal !== undefined ? { signal: request.signal } : {}),
      },
      deps?.fetchImpl ?? fetch,
    );
  };
  const cacheKey = `${session.tenantId}:${session.oid}`;
  let response = await send(sessionCache.get(cacheKey) ?? session);
  const usesChatToken = request.signIn !== "picture";
  if (response.status === 401 && usesChatToken) {
    request.onTurnedDown?.();
    sessionCache.delete(cacheKey);
    response = await send(await ensureTeamsSession(session.tenantId, session.oid, deps));
  }
  const isPastEnd = request.range !== undefined && response.status === 416;
  if (!isPastEnd) assertTeamsResponse(request.operation, response);
  return response;
}

async function getTeamsJson(
  session: TeamsAuthSession,
  request: TeamsRequest,
  deps?: TeamsApiDeps,
): Promise<Record<string, unknown>> {
  return asRecord(await (await requestTeams(session, request, deps)).json());
}

function readBackwardLink(data: Record<string, unknown>): string {
  return asString(asRecord(data["_metadata"])["backwardLink"]);
}

/** Lists the tenant's Teams channels and chats, and whether that is all of them. */
export async function fetchTeamsConversations(
  session: TeamsAuthSession,
  deps?: TeamsApiDeps,
): Promise<{
  readonly conversations: ReadonlyArray<ParsedTeamsConversation>;
  readonly isComplete: boolean;
  readonly isCut: boolean;
}> {
  const listUrl = `${session.chatService}/v1/users/ME/conversations?view=msnp24Equivalent&startTime=0&pageSize=`;
  const accountKey = `${session.tenantId}:${session.oid}`;
  const { rows, isComplete, isCut } = await readTeamsList(accountKey, async (page) => {
    const url = typeof page === "string" ? page : `${listUrl}${String(page)}`;
    const data = await getTeamsJson(session, { operation: "conversation list", url }, deps);
    return { rows: asRecords(data["conversations"]), nextUrl: readBackwardLink(data) };
  });
  return { conversations: parseTeamsConversations(rows, session), isComplete, isCut };
}

/** Messages from one Teams request, with the ids of those their author has deleted. */
export interface TeamsMessagePage {
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly deletedExternalIds: ReadonlyArray<string>;
  readonly completeFromMs: number;
  /** Where the messages before these are, or empty when there are none. */
  readonly olderUrl: string;
}

/** Fetches messages the way Teams keeps them: the newest, or those behind an `olderUrl`. */
export async function fetchTeamsRows(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
  olderUrl?: string,
): Promise<{
  readonly rows: ReadonlyArray<Record<string, unknown>>;
  readonly olderUrl: string;
}> {
  const url =
    olderUrl ??
    `${session.chatService}/v1/users/ME/conversations/${encodeURIComponent(conversationId)}/messages?view=msnp24Equivalent|supportsMessageProperties&pageSize=${String(MESSAGE_PAGE_SIZE)}&startTime=1`;
  const data = await getTeamsJson(session, { operation: "messages", url }, deps);
  const rows = Array.isArray(data["messages"]) ? data["messages"].map(asRecord) : [];
  return { rows, olderUrl: readBackwardLink(data) };
}

/** Fetches the newest messages of one Teams conversation, or those behind an `olderUrl`. */
export async function fetchTeamsMessages(
  session: TeamsAuthSession,
  conversationId: string,
  deps?: TeamsApiDeps,
  pageUrl?: string,
): Promise<TeamsMessagePage> {
  const { rows, olderUrl } = await fetchTeamsRows(session, conversationId, deps, pageUrl);
  const messages: Array<ParsedChatMessage> = [];
  for (const raw of rows) {
    const message = parseTeamsMessage(raw, session.selfMri);
    if (message !== undefined) messages.push(message);
  }
  return {
    messages,
    deletedExternalIds: rows.filter(isDeletedTeamsMessage).map(readTeamsMessageId),
    completeFromMs: olderUrl.length > 0 ? Math.min(...rows.map(readTeamsMessageMs)) : 0,
    olderUrl,
  };
}
