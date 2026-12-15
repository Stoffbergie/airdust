// @effect-diagnostics globalFetch:off globalDate:off globalTimers:off -- HTTP adapter boundary for Microsoft Teams internal endpoints.
import type {
  ActivityItem,
  Availability,
  CalendarEvent,
  Channel,
  Conversation,
  MeetingRsvpAction,
  Message,
  MessageMention,
  PresenceInfo,
  SettableAvailability,
  Team,
  UserProfile,
} from "@teamdust/contracts";
import {
  canonicalMri,
  canonicalUserMri,
  displayNameFromUpn,
  mriObjectId,
} from "@teamdust/shared/avatarMri";
import {
  buildQuoteReplyHtml,
  buildTeamsMentionsPayload,
  classifyConversationKind,
  escapeHtml,
  htmlToPlainText,
  injectTeamsMentionMarkup,
  isSystemNoiseConversation,
  normalizePreviewText,
  parseConsumptionHorizonMs,
} from "@teamdust/shared/messageFormat";

import type { ReadReceiptInput } from "../store/CacheDb.ts";
import {
  asArray,
  asRecord,
  asString,
  parseActivityNotification,
  parseConsumptionHorizons,
  parseTeamsMessage,
} from "./teamsMessageParser.ts";
import {
  decodeJwtPayload,
  extractTokenOid,
  getAuthTokenForTenant,
  invalidateTokenCache,
  type ExtractedToken,
} from "./tokenStore.ts";

const AUTHZ_URL = "https://teams.microsoft.com/api/authsvc/v1.0/authz";
const DEFAULT_AMS_URL = "https://api.asm.skype.com";
const DEFAULT_REGISTRAR_URL = "https://teams.microsoft.com/registrar/prod/V2/registrations";
const REQUEST_TIMEOUT_MS = 30_000;
const POLL_TIMEOUT_MS = 45_000;
const TEAMS_ORIGIN = "https://teams.microsoft.com";
const TEAMS_REFERER = "https://teams.microsoft.com/";
const TEAMS_WEB_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DM_THREAD_PATTERN = /^19:([a-f0-9-]+)_([a-f0-9-]+)@unq\.gbl\.spaces$/i;
const MIN_RETRY_AFTER_MS = 1_000;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_INLINE_RETRY_WAIT_MS = 5_000;

export interface TeamsApiClientOptions {
  readonly fetch?: typeof fetch | undefined;
  readonly getAuthToken?: ((tenantId: string) => Promise<ExtractedToken | null>) | undefined;
  readonly invalidateTokenCache?: (() => void) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function createHttpError(message: string, status: number): Error & { readonly status: number } {
  return Object.assign(new Error(message), { status });
}

function clampRetryAfterMs(ms: number): number {
  if (!Number.isFinite(ms)) return MIN_RETRY_AFTER_MS;
  return Math.max(MIN_RETRY_AFTER_MS, Math.min(MAX_RETRY_AFTER_MS, Math.round(ms)));
}

/** Parses an HTTP Retry-After header (numeric seconds or HTTP date), clamped to 1s..60s. */
export function parseRetryAfterMs(headerValue: string | null, nowMs: number): number {
  if (headerValue === null) return MIN_RETRY_AFTER_MS;
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) return MIN_RETRY_AFTER_MS;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return clampRetryAfterMs(Number(trimmed) * 1000);
  }
  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isNaN(parsedDateMs)) {
    return clampRetryAfterMs(parsedDateMs - nowMs);
  }
  return MIN_RETRY_AFTER_MS;
}

export interface RegionGtms {
  readonly chatService: string;
  readonly middleTier: string;
  readonly presenceUPS: string;
  readonly unifiedPresence: string;
  readonly ams: string;
  readonly callingConversationServiceUrl: string;
  readonly callingRegistrarUrl: string;
}

export interface PollEventsResult {
  readonly supported: boolean;
  readonly events: ReadonlyArray<Record<string, unknown>>;
}

export interface ConversationsAndTeamsResult {
  readonly conversations: ReadonlyArray<Conversation>;
  readonly teams: ReadonlyArray<Team>;
  readonly readReceiptsByConversation: ReadonlyMap<string, ReadonlyArray<ReadReceiptInput>>;
}
export interface TeamsAuthSession {
  readonly tenantId: string;
  readonly upn: string;
  readonly skypeId: string;
  readonly selfMri: string;
  readonly region: string;
  readonly authToken: ExtractedToken;
  readonly skypeToken: string;
  readonly skypeExpiresAtMs: number;
  readonly regionGtms: RegionGtms;
}

export interface TeamsMessagesPageResult {
  readonly messages: ReadonlyArray<Message>;
  readonly backwardLink: string | null;
}

export function isTrustedTeamsServiceUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith(".teams.microsoft.com") ||
      host === "teams.microsoft.com" ||
      host.endsWith(".skype.com") ||
      host.endsWith(".cloud.microsoft")
    );
  } catch {
    return false;
  }
}

export function normalizeAvailability(raw: string): Availability {
  switch (raw) {
    case "Available":
    case "Busy":
    case "DoNotDisturb":
    case "BeRightBack":
    case "Away":
    case "Offline":
      return raw;
    default:
      return "PresenceUnknown";
  }
}

/** Extracts the peer MRI from a 1:1 DM thread id when member details are absent. */
function extractDmOtherMri(conversationId: string, selfMri: string): string | null {
  const match = DM_THREAD_PATTERN.exec(conversationId.trim());
  if (match === null) return null;
  const firstGuid = match[1]?.toLowerCase() ?? "";
  const secondGuid = match[2]?.toLowerCase() ?? "";
  if (firstGuid.length === 0 || secondGuid.length === 0) return null;
  const selfGuid = mriObjectId(selfMri)?.toLowerCase() ?? null;
  if (selfGuid === null) return null;
  if (firstGuid === selfGuid) return `8:orgid:${secondGuid}`;
  if (secondGuid === selfGuid) return `8:orgid:${firstGuid}`;
  return null;
}

interface ParsedSpaceTopic {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
}

function parseSpaceTopics(rawTopics: unknown): ReadonlyArray<ParsedSpaceTopic> {
  let list: ReadonlyArray<unknown> = [];
  if (typeof rawTopics === "string" && rawTopics.trim().startsWith("[")) {
    try {
      list = JSON.parse(rawTopics) as Array<unknown>;
    } catch {
      list = [];
    }
  } else if (Array.isArray(rawTopics)) {
    list = rawTopics;
  }
  const topics: Array<ParsedSpaceTopic> = [];
  for (const raw of list) {
    const entry = asRecord(raw);
    const isDeleted =
      entry.isdeleted === true ||
      entry.isDeleted === true ||
      asString(entry.isdeleted).toLowerCase() === "true" ||
      asString(entry.isDeleted).toLowerCase() === "true";
    if (isDeleted) continue;
    const id = asString(entry.id).trim();
    if (id.length === 0) continue;
    const name = asString(entry.name || entry.displayName).trim();
    const description = asString(entry.description).trim() || null;
    topics.push({ id, name, description });
  }
  return topics;
}

interface SpaceMetadata {
  readonly id: string;
  readonly groupId: string;
  readonly name: string;
  readonly description: string | null;
  readonly rawTopics: unknown;
}

interface TopicMetadata {
  readonly id: string;
  readonly groupId: string;
  readonly spaceThreadId: string;
  readonly name: string;
  readonly description: string | null;
}

/** Parses raw Chat Service conversation payloads into conversations and teams with channels. */
function parseConversationsAndTeams(
  rawItems: ReadonlyArray<unknown>,
  session: { readonly tenantId: string; readonly selfMri: string },
): ConversationsAndTeamsResult {
  const spaces: Array<SpaceMetadata> = [];
  const spaceById = new Map<string, SpaceMetadata>();
  const spaceByGroupId = new Map<string, SpaceMetadata>();
  const topicThreads: Array<TopicMetadata> = [];

  for (const rawItem of rawItems) {
    const item = asRecord(rawItem);
    const id = asString(item.id).trim();
    if (id.length === 0 || isSystemNoiseConversation(id)) continue;
    const threadProps = asRecord(item.threadProperties);
    const threadType = asString(threadProps.threadType).trim().toLowerCase();
    const groupId = asString(threadProps.groupId).trim();
    const spaceThreadTopic = asString(threadProps.spaceThreadTopic).trim();
    const topicThreadTopic = asString(threadProps.topicThreadTopic).trim();
    const topic = asString(threadProps.topic).trim();
    const description = asString(threadProps.description).trim() || null;

    if (threadType === "space") {
      const space: SpaceMetadata = {
        id,
        groupId,
        name: spaceThreadTopic || topic || "Team",
        description,
        rawTopics: threadProps.topics,
      };
      spaces.push(space);
      spaceById.set(id, space);
      if (groupId.length > 0) {
        spaceByGroupId.set(groupId, space);
      }
    } else if (threadType === "topic") {
      topicThreads.push({
        id,
        groupId,
        spaceThreadId: asString(threadProps.spaceThreadId).trim(),
        name: topic || topicThreadTopic || "Channel",
        description,
      });
    }
  }

  const conversations: Array<Conversation> = [];
  const conversationById = new Map<string, Conversation>();
  const readReceiptsByConversation = new Map<string, ReadonlyArray<ReadReceiptInput>>();

  for (const rawItem of rawItems) {
    const item = asRecord(rawItem);
    const id = asString(item.id).trim();
    if (id.length === 0 || isSystemNoiseConversation(id)) continue;
    const threadProps = asRecord(item.threadProperties);
    const props = asRecord(item.properties);
    const lastMessage = asRecord(item.lastMessage);
    const threadType = asString(threadProps.threadType).trim().toLowerCase();
    const kind = classifyConversationKind({
      id,
      threadType,
    });
    const topic = asString(threadProps.topic).trim();
    const topicThreadTopic = asString(threadProps.topicThreadTopic).trim();
    const spaceThreadTopic = asString(threadProps.spaceThreadTopic).trim();
    const spaceThreadId = asString(threadProps.spaceThreadId).trim();
    const groupId = asString(threadProps.groupId).trim();

    let matchedSpace: SpaceMetadata | undefined;
    if (threadType === "space") {
      matchedSpace = spaceById.get(id);
    } else if (spaceThreadId.length > 0) {
      matchedSpace = spaceById.get(spaceThreadId);
    }
    if (matchedSpace === undefined && groupId.length > 0) {
      matchedSpace = spaceByGroupId.get(groupId);
    }

    const rawMembers = asArray(item.members).map((memberRaw) => {
      const m = asRecord(memberRaw);
      const mri = canonicalMri(asString(m.id));
      const displayName =
        asString(m.displayName || m.friendlyName || m.userPrincipalName).trim() || mri;
      return {
        mri,
        displayName,
        email: asString(m.userPrincipalName).trim() || null,
        role: asString(m.role) || "User",
      };
    });
    const otherMember = rawMembers.find((member) => member.mri !== session.selfMri) ?? null;
    const resolvedTopic = topic || topicThreadTopic || spaceThreadTopic;
    const title =
      resolvedTopic ||
      otherMember?.displayName ||
      asString(lastMessage.imdisplayname).trim() ||
      displayNameFromUpn(id);
    const lastMessageAt =
      asString(lastMessage.originalarrivaltime || lastMessage.composetime).trim() || null;
    const horizon = asString(props.consumptionhorizon).trim() || null;
    const lastMsgMs = lastMessageAt ? Date.parse(lastMessageAt) : 0;
    const horizonMs = parseConsumptionHorizonMs(horizon);
    const isUnread = lastMsgMs > 0 && horizonMs > 0 && lastMsgMs > horizonMs;

    const receipts = [
      ...parseConsumptionHorizons(props.consumptionhorizons, session.selfMri),
      ...parseConsumptionHorizons(threadProps.consumptionhorizons, session.selfMri),
    ];
    if (receipts.length > 0) {
      readReceiptsByConversation.set(id, receipts);
    }

    let otherMri: string | null = null;
    if (kind === "dm") {
      otherMri = otherMember?.mri ?? extractDmOtherMri(id, session.selfMri);
    }

    let channelName: string | null = null;
    if (kind === "channel") {
      if (topic.length > 0) {
        channelName = topic;
      } else if (topicThreadTopic.length > 0) {
        channelName = topicThreadTopic;
      } else if (threadType === "space") {
        channelName = "General";
      } else {
        channelName = title;
      }
    }

    const teamId = matchedSpace?.id ?? (spaceThreadId || groupId || null);
    const teamName = spaceThreadTopic || matchedSpace?.name || null;

    const conversation: Conversation = {
      id,
      tenantId: session.tenantId,
      kind,
      title,
      teamId,
      teamName,
      channelName,
      lastMessageText: normalizePreviewText(htmlToPlainText(asString(lastMessage.content))),
      lastMessageAt,
      lastMessageFrom: asString(lastMessage.imdisplayname).trim() || null,
      unreadCount: isUnread ? 1 : 0,
      isUnread,
      favorite: asString(props.favorite) === "true" || props.favorite === true,
      muted: asString(props.isMuted) === "true" || props.isMuted === true,
      saved: false,
      snoozedUntil: null,
      memberCount: rawMembers.length || Number(threadProps.memberCount ?? 0),
      members: rawMembers,
      otherMri,
      consumptionHorizon: horizon,
    };
    conversations.push(conversation);
    conversationById.set(id, conversation);
  }

  const teams: Array<Team> = [];
  for (const space of spaces) {
    const channelsById = new Map<string, Channel>();
    const spaceConv = conversationById.get(space.id);
    channelsById.set(space.id, {
      id: space.id,
      teamId: space.id,
      tenantId: session.tenantId,
      name: "General",
      description: space.description,
      isGeneral: true,
      isFavorite: spaceConv?.favorite ?? false,
      unreadCount: spaceConv?.unreadCount ?? 0,
      lastMessageAt: spaceConv?.lastMessageAt ?? null,
    });

    for (const topicEntry of parseSpaceTopics(space.rawTopics)) {
      const existing = channelsById.get(topicEntry.id);
      const conv = conversationById.get(topicEntry.id);
      if (existing !== undefined) {
        channelsById.set(topicEntry.id, {
          ...existing,
          description: existing.description ?? topicEntry.description,
        });
        continue;
      }
      const name = topicEntry.name || conv?.channelName || "Channel";
      channelsById.set(topicEntry.id, {
        id: topicEntry.id,
        teamId: space.id,
        tenantId: session.tenantId,
        name,
        description: topicEntry.description,
        isGeneral: name === "General",
        isFavorite: conv?.favorite ?? false,
        unreadCount: conv?.unreadCount ?? 0,
        lastMessageAt: conv?.lastMessageAt ?? null,
      });
    }

    for (const topicThread of topicThreads) {
      const matchesSpaceId = topicThread.spaceThreadId === space.id;
      const matchesGroupId = space.groupId.length > 0 && topicThread.groupId === space.groupId;
      if (!matchesSpaceId && !matchesGroupId) continue;
      const conv = conversationById.get(topicThread.id);
      const existing = channelsById.get(topicThread.id);
      if (existing !== undefined) {
        const resolvedName =
          existing.name.length > 0 && existing.name !== "Channel"
            ? existing.name
            : topicThread.name;
        channelsById.set(topicThread.id, {
          ...existing,
          name: resolvedName,
          description: existing.description ?? topicThread.description,
          isFavorite: conv?.favorite ?? existing.isFavorite,
          unreadCount: conv?.unreadCount ?? existing.unreadCount,
          lastMessageAt: conv?.lastMessageAt ?? existing.lastMessageAt,
        });
      } else {
        channelsById.set(topicThread.id, {
          id: topicThread.id,
          teamId: space.id,
          tenantId: session.tenantId,
          name: topicThread.name,
          description: topicThread.description,
          isGeneral: topicThread.name === "General",
          isFavorite: conv?.favorite ?? false,
          unreadCount: conv?.unreadCount ?? 0,
          lastMessageAt: conv?.lastMessageAt ?? null,
        });
      }
    }

    teams.push({
      id: space.id,
      tenantId: session.tenantId,
      name: space.name,
      description: space.description,
      channels: [...channelsById.values()],
    });
  }

  return { conversations, teams, readReceiptsByConversation };
}

/** Verifies that an authtoken and exchanged skypeToken belong to the expected tenant and identity. */
export function assertSessionTokenIdentity(
  expectedTenantId: string,
  authToken: ExtractedToken,
  skypePayload: Record<string, unknown> | null,
): { readonly skypeId: string } {
  const targetTenant = expectedTenantId.trim();
  if (targetTenant.length === 0) {
    throw new Error("Expected a non-empty tenantId for Teams session verification.");
  }
  if (authToken.tenantId !== targetTenant) {
    throw new Error(
      `Teams authtoken tenant mismatch: expected ${targetTenant}, got ${authToken.tenantId ?? "none"}.`,
    );
  }
  if (typeof skypePayload?.tid === "string") {
    const skypeTenant = skypePayload.tid.trim();
    if (skypeTenant.length > 0 && skypeTenant !== targetTenant) {
      throw new Error(
        `Teams skypeToken tenant mismatch: expected ${targetTenant}, got ${skypeTenant}.`,
      );
    }
  }
  const authSkypeId = authToken.skypeId?.trim() ?? "";
  const claimedSkypeId = asString(skypePayload?.skypeid).trim();
  if (
    authSkypeId.length > 0 &&
    claimedSkypeId.length > 0 &&
    authSkypeId.toLowerCase() !== claimedSkypeId.toLowerCase()
  ) {
    throw new Error(
      `Teams skypeToken identity mismatch: authtoken has ${authSkypeId}, skypeToken has ${claimedSkypeId}.`,
    );
  }
  const skypeOid = extractTokenOid(skypePayload);
  if (
    authToken.oid !== undefined &&
    skypeOid !== undefined &&
    authToken.oid.toLowerCase() !== skypeOid.toLowerCase()
  ) {
    throw new Error(
      `Teams skypeToken oid mismatch: authtoken has ${authToken.oid}, skypeToken has ${skypeOid}.`,
    );
  }
  return { skypeId: authSkypeId || claimedSkypeId };
}

/** HTTP client for Microsoft Teams internal Chat Service, Middle Tier, and Presence APIs. */
export class TeamsApiClient {
  private readonly tenantId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly getAuthTokenImpl: (tenantId: string) => Promise<ExtractedToken | null>;
  private readonly invalidateTokenCacheImpl: () => void;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly nowImpl: () => number;
  private session: TeamsAuthSession | null = null;
  private inFlightSession: Promise<TeamsAuthSession> | null = null;
  private rateLimitedUntilMs = 0;
  private pollEndpointUrl: string | null = null;
  private presenceUnavailable = false;
  private longPollUnsupported = false;

  constructor(tenantId: string, options?: TeamsApiClientOptions) {
    const trimmed = tenantId.trim();
    if (trimmed.length === 0) {
      throw new Error("TeamsApiClient requires a non-empty tenantId.");
    }
    this.tenantId = trimmed;
    this.fetchImpl = options?.fetch ?? fetch;
    this.getAuthTokenImpl = options?.getAuthToken ?? getAuthTokenForTenant;
    this.invalidateTokenCacheImpl = options?.invalidateTokenCache ?? invalidateTokenCache;
    this.sleepImpl = options?.sleep ?? defaultSleep;
    this.nowImpl = options?.now ?? (() => Date.now());
  }

  private async fetchSession(): Promise<TeamsAuthSession> {
    const authToken = await this.getAuthTokenImpl(this.tenantId);
    if (authToken === null) {
      throw new Error(`No valid Teams authtoken found for tenant ${this.tenantId}.`);
    }
    const response = await this.fetchImpl(AUTHZ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken.token}`,
        "ms-teams-authz-type": "TokenRefresh",
        "User-Agent": TEAMS_WEB_UA,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw createHttpError(
        `Teams authz failed (${response.status}): ${body.slice(0, 200)}`,
        response.status,
      );
    }
    const payload = asRecord(await response.json());
    const tokens = asRecord(payload.tokens);
    const skypeToken = asString(tokens.skypeToken);
    if (skypeToken.length === 0) {
      throw new Error("Teams authz response did not include a skypeToken.");
    }
    const expiresInSeconds = typeof tokens.expiresIn === "number" ? tokens.expiresIn : 3600;
    const rawRegion = asRecord(payload.regionGtms);
    const chatService =
      asString(rawRegion.chatService) || "https://emea.ng.msg.teams.microsoft.com";
    const middleTier = asString(rawRegion.middleTier) || "https://teams.microsoft.com/api/mt/emea";
    const presenceUPS = asString(rawRegion.presenceUPS).trim();
    const unifiedPresence =
      asString(rawRegion.unifiedPresence).trim() || "https://presence.teams.microsoft.com";
    const ams = asString(rawRegion.ams) || DEFAULT_AMS_URL;
    const callingConversationServiceUrl =
      asString(rawRegion.calling_conversationServiceUrl) ||
      "https://api.flightproxy.teams.microsoft.com/api/v2/epconv";
    const callingRegistrarUrl = asString(rawRegion.calling_registrarUrl) || DEFAULT_REGISTRAR_URL;

    const skypePayload = decodeJwtPayload(skypeToken);
    const region =
      asString(payload.region || skypePayload?.rgn)
        .trim()
        .toLowerCase() || "global";
    const { skypeId } = assertSessionTokenIdentity(this.tenantId, authToken, skypePayload);
    const selfMri = canonicalUserMri(skypeId);

    this.presenceUnavailable = false;
    this.session = {
      tenantId: this.tenantId,
      upn: authToken.upn ?? "",
      skypeId,
      selfMri,
      region,
      authToken,
      skypeToken,
      skypeExpiresAtMs: this.nowImpl() + expiresInSeconds * 1000,
      regionGtms: {
        chatService,
        middleTier,
        presenceUPS,
        unifiedPresence,
        ams,
        callingConversationServiceUrl,
        callingRegistrarUrl,
      },
    };
    return this.session;
  }

  async ensureSession(): Promise<TeamsAuthSession> {
    if (this.session !== null && this.session.skypeExpiresAtMs - this.nowImpl() > 60_000) {
      return this.session;
    }
    if (this.inFlightSession !== null) {
      return this.inFlightSession;
    }
    const pending = this.fetchSession().finally(() => {
      if (this.inFlightSession === pending) {
        this.inFlightSession = null;
      }
    });
    this.inFlightSession = pending;
    return pending;
  }

  private async waitForRateLimitGate(label: string): Promise<void> {
    while (this.nowImpl() < this.rateLimitedUntilMs) {
      const remainingMs = this.rateLimitedUntilMs - this.nowImpl();
      if (remainingMs <= 0) return;
      if (remainingMs > MAX_INLINE_RETRY_WAIT_MS) {
        throw createHttpError(
          `${label} (429): rate limited for ${Math.ceil(remainingMs / 1000)}s`,
          429,
        );
      }
      await this.sleepImpl(remainingMs);
    }
  }

  private async authenticatedRequest(
    authMode: "skype" | "bearer",
    url: string,
    init?: RequestInit,
  ): Promise<Response> {
    const label = authMode === "skype" ? "Teams request failed" : "Teams bearer request failed";
    let retried401 = false;
    let retried429 = false;

    for (;;) {
      await this.waitForRateLimitGate(label);

      const session = await this.ensureSession();
      const authHeaders: Record<string, string> =
        authMode === "skype"
          ? { Authentication: `skypetoken=${session.skypeToken}` }
          : { Authorization: `Bearer ${session.authToken.token}` };
      const headers = new Headers(init?.headers);
      for (const [key, value] of Object.entries(authHeaders)) {
        if (!headers.has(key)) headers.set(key, value);
      }
      if (!headers.has("User-Agent")) headers.set("User-Agent", TEAMS_WEB_UA);
      const response = await this.fetchImpl(url, {
        ...init,
        headers,
        signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (response.status === 429) {
        const nowMs = this.nowImpl();
        const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"), nowMs);
        this.rateLimitedUntilMs = Math.max(this.rateLimitedUntilMs, nowMs + retryAfterMs);
        const body = await response.text().catch(() => "");
        if (!retried429 && this.rateLimitedUntilMs - nowMs <= MAX_INLINE_RETRY_WAIT_MS) {
          retried429 = true;
          continue;
        }
        throw createHttpError(`${label} (429): ${body.slice(0, 200)}`, 429);
      }

      if (response.status === 401 && !retried401) {
        retried401 = true;
        await response.text().catch(() => "");
        this.session = null;
        this.invalidateTokenCacheImpl();
        await this.ensureSession();
        continue;
      }

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw createHttpError(
          `${label} (${response.status}): ${body.slice(0, 200)}`,
          response.status,
        );
      }
      return response;
    }
  }

  private skypeRequest(url: string, init?: RequestInit): Promise<Response> {
    return this.authenticatedRequest("skype", url, init);
  }

  private bearerRequest(url: string, init?: RequestInit): Promise<Response> {
    return this.authenticatedRequest("bearer", url, init);
  }

  async syncConversationsAndTeams(pageSize = 80): Promise<ConversationsAndTeamsResult> {
    const session = await this.ensureSession();
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations?view=msnp24Equivalent&pageSize=${pageSize}&startTime=0`;
    const response = await this.skypeRequest(url);
    const data = asRecord(await response.json());
    return parseConversationsAndTeams(asArray(data.conversations), session);
  }

  async listMessagesPage(
    conversationId: string,
    options?: { readonly pageSize?: number; readonly backwardLink?: string | null },
  ): Promise<TeamsMessagesPageResult> {
    const session = await this.ensureSession();
    const pageSize = Math.max(1, Math.min(options?.pageSize ?? 60, 200));
    let url: string;
    if (options?.backwardLink) {
      if (!isTrustedTeamsServiceUrl(options.backwardLink)) {
        throw new Error("Refused untrusted Teams pagination link.");
      }
      url = options.backwardLink;
    } else {
      const encodedId = encodeURIComponent(conversationId);
      url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedId}/messages?view=msnp24Equivalent|supportsMessageProperties&pageSize=${pageSize}&startTime=1`;
    }

    const response = await this.skypeRequest(url);
    const data = asRecord(await response.json());
    const metadata = asRecord(data._metadata);
    const rawBackwardLink = asString(metadata.backwardLink).trim();
    const backwardLink =
      rawBackwardLink.length > 0 && isTrustedTeamsServiceUrl(rawBackwardLink)
        ? rawBackwardLink
        : null;

    const messages: Array<Message> = [];
    for (const rawItem of asArray(data.messages)) {
      const parsed = parseTeamsMessage({
        raw: asRecord(rawItem),
        conversationId,
        tenantId: session.tenantId,
        selfMri: session.selfMri,
      });
      if (parsed !== null) messages.push(parsed);
    }
    return { messages, backwardLink };
  }

  async listActivityFeed(
    pageSize = 50,
    conversationTitleLookup?: (conversationId: string) => string | null,
  ): Promise<{
    readonly items: ReadonlyArray<ActivityItem>;
    readonly notificationsHorizonMs: number;
  }> {
    const session = await this.ensureSession();
    const encodedId = encodeURIComponent("48:notifications");
    let notificationsHorizonMs = 0;
    try {
      const convRes = await this.skypeRequest(
        `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedId}?view=msnp24Equivalent`,
      );
      const convData = asRecord(await convRes.json());
      const props = asRecord(convData.properties);
      notificationsHorizonMs = parseConsumptionHorizonMs(asString(props.consumptionhorizon));
    } catch {
      notificationsHorizonMs = 0;
    }

    const msgRes = await this.skypeRequest(
      `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedId}/messages?view=msnp24Equivalent|supportsMessageProperties&pageSize=${pageSize}&startTime=1`,
    );
    const data = asRecord(await msgRes.json());
    const items: Array<ActivityItem> = [];
    for (const rawItem of asArray(data.messages)) {
      const parsed = parseActivityNotification({
        raw: asRecord(rawItem),
        tenantId: session.tenantId,
        notificationsHorizonMs,
        conversationTitleLookup,
      });
      if (parsed !== null) items.push(parsed);
    }
    return { items, notificationsHorizonMs };
  }

  /**
   * Registers a Trouter signaling URL (`surl`) so Teams pushes real-time chat events over
   * WebSocket.
   */
  async registerTrouterEndpoint(options: {
    readonly surl: string;
    readonly epid: string;
    readonly ttlSeconds?: number;
  }): Promise<void> {
    const session = await this.ensureSession();
    const ttl = Math.max(300, Math.min(options.ttlSeconds ?? 86_400, 86_400));
    const registrarRes = await this.fetchImpl(DEFAULT_REGISTRAR_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.authToken.token}`,
        "X-Skypetoken": session.skypeToken,
        "Content-Type": "application/json",
        "User-Agent": TEAMS_WEB_UA,
      },
      body: JSON.stringify({
        clientDescription: {
          appId: "com.microsoft.teams",
          aesKey: "",
          languageId: "en-US",
          platform: "MacOS",
          templateKey: "TeamsWeb_2.0",
          platformUIVersion: "27/1.0.0.2024010101",
        },
        registrationId: options.epid,
        nodeId: "",
        transports: {
          TROUTER: [
            {
              context: "",
              creationTime: "",
              path: options.surl,
              ttl,
            },
          ],
        },
      }),
    });
    if (registrarRes.ok) return;

    const endpointRes = await this.skypeRequest(
      `${session.regionGtms.chatService}/v1/users/ME/endpoints`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpointFeatures:
            "Agent,Presence2015,MessageProperties,CustomUserProperties,NotificationStream,SupportsMessageProperties",
        }),
      },
    );
    const endpointLocation = endpointRes.headers.get("location");
    if (!endpointLocation) {
      throw new Error(
        `Trouter registration failed (${registrarRes.status}) and no fallback endpoint location.`,
      );
    }
    await this.skypeRequest(`${endpointLocation}/subscriptions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channelType: "trouter",
        trouterUrl: options.surl,
        interestedResources: [
          "/v1/users/ME/conversations/ALL/properties",
          "/v1/users/ME/conversations/ALL/messages",
          "/v1/threads/ALL",
        ],
      }),
    });
  }

  async sendMessage(options: {
    readonly conversationId: string;
    readonly content: string;
    readonly format: "text" | "html";
    readonly displayName: string;
    readonly subject?: string | undefined;
    readonly rootMessageId?: string | undefined;
    readonly quote?:
      | {
          readonly messageId: string;
          readonly authorName: string;
          readonly text: string;
        }
      | undefined;
    readonly mentions?: ReadonlyArray<MessageMention> | undefined;
    readonly clientMessageId?: string | undefined;
  }): Promise<{ readonly id: string; readonly createdAt: string }> {
    const session = await this.ensureSession();
    const targetConversation = options.rootMessageId
      ? `${options.conversationId};messageid=${options.rootMessageId}`
      : options.conversationId;
    const encodedId = encodeURIComponent(targetConversation);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedId}/messages`;

    const rawInnerHtml =
      options.format === "html" ? options.content : `<p>${escapeHtml(options.content)}</p>`;
    const mentionResult = injectTeamsMentionMarkup(rawInnerHtml, options.mentions ?? []);
    const activeMentions = mentionResult.activeMentions;
    const isHtml =
      options.format === "html" ||
      options.quote !== undefined ||
      activeMentions.length > 0 ||
      Boolean(options.subject?.trim());
    let finalContent = options.content;
    if (options.quote !== undefined) {
      finalContent = buildQuoteReplyHtml({
        quoteMessageId: options.quote.messageId,
        quoteAuthorName: options.quote.authorName,
        quoteText: options.quote.text,
        replyHtml: mentionResult.html,
      });
    } else if (isHtml) {
      finalContent = mentionResult.html;
    }

    const clientMessageId = options.clientMessageId?.trim() || String(this.nowImpl());
    const mentionsPayload =
      activeMentions.length > 0 ? buildTeamsMentionsPayload(activeMentions) : [];
    const normalizedSubject = options.subject?.trim() || null;

    const response = await this.skypeRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: finalContent,
        messagetype: isHtml ? "RichText/Html" : "Text",
        contenttype: isHtml ? "RichText/Html" : "text",
        amsreferences: [],
        clientmessageid: clientMessageId,
        imdisplayname: options.displayName,
        properties: {
          importance: "",
          subject: normalizedSubject,
          ...(mentionsPayload.length > 0 ? { mentions: mentionsPayload } : {}),
          ...(isHtml ? { formatVariant: "RichText/Html" } : {}),
        },
      }),
    });
    const body = asRecord(await response.json().catch(() => ({})));
    const arrival =
      typeof body.OriginalArrivalTime === "number" ? body.OriginalArrivalTime : Date.now();
    return {
      id: String(arrival),
      createdAt: new Date(arrival).toISOString(),
    };
  }

  async editMessage(options: {
    readonly conversationId: string;
    readonly messageId: string;
    readonly content: string;
    readonly format: "text" | "html";
  }): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(options.conversationId);
    const encodedMsg = encodeURIComponent(options.messageId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/messages/${encodedMsg}`;
    await this.skypeRequest(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: options.content,
        messagetype: options.format === "html" ? "RichText/Html" : "Text",
        contenttype: options.format === "html" ? "RichText/Html" : "text",
      }),
    });
  }

  async deleteMessage(conversationId: string, messageId: string): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(conversationId);
    const encodedMsg = encodeURIComponent(messageId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/messages/${encodedMsg}`;
    await this.skypeRequest(url, { method: "DELETE" });
  }

  async setReaction(options: {
    readonly conversationId: string;
    readonly messageId: string;
    readonly reactionKey: string;
    readonly action: "add" | "remove";
  }): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(options.conversationId);
    const encodedMsg = encodeURIComponent(options.messageId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/messages/${encodedMsg}/properties?name=emotions`;
    await this.skypeRequest(url, {
      method: options.action === "add" ? "PUT" : "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        emotions: {
          key: options.reactionKey,
          value: String(Date.now()),
        },
      }),
    });
  }

  async setPinnedMessage(
    conversationId: string,
    messageId: string,
    pinned: boolean,
  ): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(conversationId);
    const encodedMsg = encodeURIComponent(messageId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/messages/${encodedMsg}/properties?name=pinned`;
    await this.skypeRequest(url, {
      method: pinned ? "PUT" : "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned }),
    });
  }

  async markConversationRead(
    conversationId: string,
    read: boolean,
    lastMessageMs: number,
  ): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(conversationId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/properties?name=consumptionhorizon`;
    const now = Date.now();
    const horizon = read ? `${Math.max(lastMessageMs, now)};${now};${lastMessageMs}` : "0;0;0";
    await this.skypeRequest(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consumptionhorizon: horizon }),
    });
  }

  async setFavorite(conversationId: string, favorite: boolean): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(conversationId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/properties`;
    await this.skypeRequest(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorite }),
    });
  }

  async setMuted(conversationId: string, muted: boolean): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(conversationId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/properties?name=isMuted`;
    await this.skypeRequest(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isMuted: muted }),
    });
  }

  async sendTyping(conversationId: string): Promise<void> {
    const session = await this.ensureSession();
    const encodedConv = encodeURIComponent(conversationId);
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/messages`;
    await this.skypeRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "",
        messagetype: "Control/Typing",
        contenttype: "Application/Message",
      }),
    });
  }

  async createChat(options: {
    readonly memberMris: ReadonlyArray<string>;
    readonly topic?: string | undefined;
  }): Promise<string> {
    const session = await this.ensureSession();
    const url = `${session.regionGtms.chatService}/v1/threads`;
    const uniqueMembers = [...new Set([session.selfMri, ...options.memberMris.map(canonicalMri)])];
    const response = await this.skypeRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        members: uniqueMembers.map((id) => ({ id, role: "Admin" })),
        properties: {
          threadType: "chat",
          ...(options.topic ? { topic: options.topic } : {}),
        },
      }),
    });
    const location = response.headers.get("location") ?? "";
    const threadId = location.split("/threads/")[1]?.trim() ?? "";
    if (threadId.length === 0) {
      throw new Error("Teams create chat response did not include a thread location.");
    }
    return threadId;
  }

  async sendAttachment(options: {
    readonly conversationId: string;
    readonly fileName: string;
    readonly mimeType: string;
    readonly bytes: Uint8Array;
    readonly displayName: string;
    readonly participantIds: ReadonlyArray<string>;
    readonly caption?: string | undefined;
    readonly rootMessageId?: string | undefined;
  }): Promise<{ readonly id: string; readonly createdAt: string; readonly url: string }> {
    const session = await this.ensureSession();
    const isImage = options.mimeType.startsWith("image/");
    const amsBase = session.regionGtms.ams || DEFAULT_AMS_URL;
    const createResponse = await this.fetchImpl(`${amsBase}/v1/objects`, {
      method: "POST",
      headers: {
        Authorization: `skype_token ${session.skypeToken}`,
        "Content-Type": "application/json",
        "X-Client-Version": "0/0.0.0.0",
      },
      body: JSON.stringify({
        type: isImage ? "pish/image" : "sharing/file",
        permissions: Object.fromEntries(options.participantIds.map((id) => [id, ["read"]])),
        ...(isImage ? {} : { filename: options.fileName }),
      }),
    });
    if (!createResponse.ok) {
      throw new Error(`AMS create failed (${createResponse.status})`);
    }
    const created = asRecord(await createResponse.json());
    const objectId = asString(created.id).trim();
    if (objectId.length === 0) throw new Error("AMS create missing object id");

    const uploadPath = isImage ? "imgpsh" : "original";
    const uploadResponse = await this.fetchImpl(
      `${amsBase}/v1/objects/${encodeURIComponent(objectId)}/content/${uploadPath}`,
      {
        method: "PUT",
        headers: {
          Authorization: `skype_token ${session.skypeToken}`,
          "Content-Type": options.mimeType,
        },
        body: Buffer.from(options.bytes),
      },
    );
    if (!uploadResponse.ok) {
      throw new Error(`AMS upload failed (${uploadResponse.status})`);
    }

    const targetConversation = options.rootMessageId
      ? `${options.conversationId};messageid=${options.rootMessageId}`
      : options.conversationId;
    const encodedConv = encodeURIComponent(targetConversation);
    const objectUrl = `${amsBase}/v1/objects/${encodeURIComponent(objectId)}`;
    const mediaUrl = isImage ? `${objectUrl}/views/imgpsh_fullsize_anim` : objectUrl;
    const captionTrimmed = options.caption?.trim() ?? "";
    const captionHtml = captionTrimmed.length > 0 ? `<p>${escapeHtml(captionTrimmed)}</p>` : "";
    const content = isImage
      ? `${captionHtml}<p><img src="${mediaUrl}" alt="${escapeHtml(options.fileName)}" /></p>`
      : `${captionHtml}<p><a href="${mediaUrl}">${escapeHtml(options.fileName)}</a></p>`;

    const response = await this.skypeRequest(
      `${session.regionGtms.chatService}/v1/users/ME/conversations/${encodedConv}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          messagetype: "RichText/Html",
          contenttype: "RichText/Html",
          amsreferences: [objectId],
          clientmessageid: String(Date.now()),
          imdisplayname: options.displayName,
        }),
      },
    );
    const body = asRecord(await response.json().catch(() => ({})));
    const arrival =
      typeof body.OriginalArrivalTime === "number" ? body.OriginalArrivalTime : Date.now();
    return { id: String(arrival), createdAt: new Date(arrival).toISOString(), url: mediaUrl };
  }

  async listCalendarEvents(
    startIso: string,
    endIso: string,
  ): Promise<ReadonlyArray<CalendarEvent>> {
    const session = await this.ensureSession();
    const url = `${session.regionGtms.middleTier}/beta/me/calendarEvents?StartDate=${encodeURIComponent(startIso)}&EndDate=${encodeURIComponent(endIso)}`;
    const response = await this.bearerRequest(url);
    const payload = asRecord(await response.json());
    const rawEvents = asArray(payload.value ?? payload.events);
    const events: Array<CalendarEvent> = [];
    for (const rawEvent of rawEvents) {
      const event = asRecord(rawEvent);
      const id = asString(event.objectId || event.iCalUid || event.id).trim();
      if (id.length === 0) continue;
      const organizer = asRecord(event.organizer);
      const online = asRecord(event.onlineMeeting);
      const joinUrl = asString(event.skypeTeamsMeetingUrl || online.joinUrl).trim() || null;
      events.push({
        id,
        tenantId: session.tenantId,
        subject: asString(event.subject).trim() || "(No title)",
        organizerName: asString(organizer.name || event.organizerName).trim() || "Organizer",
        organizerEmail: asString(organizer.address || event.organizerAddress).trim() || null,
        startAt: asString(event.startTime),
        endAt: asString(event.endTime),
        isAllDay: Boolean(event.isAllDayEvent),
        location: asString(event.location).trim() || null,
        joinUrl,
        conversationId: asString(event.threadId || event.skypeTeamsData).trim() || null,
        responseStatus: "accepted",
        isOnlineMeeting: Boolean(event.isOnlineMeeting) || joinUrl !== null,
        attendees: [],
      });
    }
    return events;
  }

  async rsvpCalendarEvent(
    eventId: string,
    action: MeetingRsvpAction,
    comment?: string,
  ): Promise<void> {
    const session = await this.ensureSession();
    const actionSegment = action === "tentative" ? "tentativelyAccept" : action;
    const url = `${session.regionGtms.middleTier}/beta/me/calendarEvents/${encodeURIComponent(eventId)}/${actionSegment}`;
    await this.bearerRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ comment: comment ?? "", sendResponse: true }),
    });
  }

  async searchPeople(query: string): Promise<ReadonlyArray<UserProfile>> {
    const session = await this.ensureSession();
    const url = `${session.regionGtms.middleTier}/beta/users/searchV2?includeDLs=false&includeBots=true&enableGuest=true&source=newChat&skypeTeamsInfo=true`;
    const response = await this.bearerRequest(url, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=UTF-8",
        Origin: TEAMS_ORIGIN,
        Referer: TEAMS_REFERER,
      },
      body: query,
    });
    const payload = asRecord(await response.json());
    const rows = asArray(payload.value ?? payload);
    return rows
      .map((raw): UserProfile | null => {
        const row = asRecord(raw);
        const mri = canonicalMri(asString(row.mri));
        if (mri.length === 0) return null;
        return {
          mri,
          displayName: asString(row.displayName).trim() || mri,
          email: asString(row.email || row.userPrincipalName).trim() || null,
          jobTitle: asString(row.jobTitle).trim() || null,
          department: asString(row.department).trim() || null,
          companyName: asString(row.companyName).trim() || null,
          tenantName: asString(row.tenantName).trim() || null,
          location: asString(row.userLocation).trim() || null,
          avatarUrl: null,
        };
      })
      .filter((profile): profile is UserProfile => profile !== null);
  }

  private async presenceRequest(path: string, init: RequestInit): Promise<Response> {
    const session = await this.ensureSession();
    const baseUrl = (session.regionGtms.presenceUPS || session.regionGtms.unifiedPresence).replace(
      /\/+$/,
      "",
    );
    const headers = new Headers(init.headers);
    const defaults: Readonly<Record<string, string>> = {
      Authorization: `Bearer ${session.authToken.token}`,
      "x-skypetoken": session.skypeToken,
      Origin: TEAMS_ORIGIN,
      Referer: TEAMS_REFERER,
      "User-Agent": TEAMS_WEB_UA,
      "Content-Type": "application/json",
    };
    for (const [key, value] of Object.entries(defaults)) {
      if (!headers.has(key)) headers.set(key, value);
    }
    return this.fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers,
    });
  }

  async getPresence(userMris: ReadonlyArray<string>): Promise<ReadonlyArray<PresenceInfo>> {
    if (userMris.length === 0 || this.presenceUnavailable) return [];
    const response = await this.presenceRequest("/v1/presence/getpresence", {
      method: "POST",
      body: JSON.stringify(userMris.map((mri) => ({ mri }))),
    });
    if (response.status === 401) {
      this.presenceUnavailable = true;
      return [];
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Teams presence request failed (${response.status}): ${body.slice(0, 200)}`);
    }
    const rows = asArray(await response.json());
    return rows
      .map((raw): PresenceInfo | null => {
        const entry = asRecord(raw);
        const mri = canonicalMri(asString(entry.mri));
        if (mri.length === 0) return null;
        const inner = asRecord(entry.presence);
        const availability = normalizeAvailability(asString(inner.availability));
        return {
          mri,
          availability,
          activity: asString(inner.activity) || availability,
          statusMessage: asString(asRecord(inner.statusMessage).message).trim() || null,
        };
      })
      .filter((entry): entry is PresenceInfo => entry !== null);
  }

  async setAvailability(availability: SettableAvailability): Promise<void> {
    const response = await this.presenceRequest("/v1/me/forceavailability/", {
      method: "PUT",
      body: JSON.stringify({ availability }),
    });
    if (response.status === 401) {
      this.presenceUnavailable = true;
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Teams availability request failed (${response.status}): ${body.slice(0, 200)}`,
      );
    }
  }

  /**
   * Opens or reuses a Teams Chat Service long-poll subscription endpoint and fetches the next event
   * batch.
   */
  async pollEvents(): Promise<PollEventsResult> {
    if (this.longPollUnsupported) {
      return { supported: false, events: [] };
    }
    const session = await this.ensureSession();
    if (this.pollEndpointUrl === null) {
      const endpointRes = await this.fetchImpl(
        `${session.regionGtms.chatService}/v1/users/ME/endpoints`,
        {
          method: "POST",
          headers: {
            Authentication: `skypetoken=${session.skypeToken}`,
            "User-Agent": TEAMS_WEB_UA,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ endpointFeatures: "Agent" }),
          signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
        },
      );
      if (endpointRes.status === 410) {
        this.longPollUnsupported = true;
        this.pollEndpointUrl = null;
        return { supported: false, events: [] };
      }
      if (!endpointRes.ok) {
        const body = await endpointRes.text().catch(() => "");
        throw new Error(`Teams request failed (${endpointRes.status}): ${body.slice(0, 200)}`);
      }
      const endpointLocation = endpointRes.headers.get("location");
      if (!endpointLocation) {
        throw new Error("Teams long-poll endpoint registration missing location header.");
      }
      await this.skypeRequest(`${endpointLocation}/subscriptions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelType: "httpLongPoll",
          interestedResources: [
            "/v1/users/ME/conversations/ALL/properties",
            "/v1/users/ME/conversations/ALL/messages",
            "/v1/threads/ALL",
          ],
        }),
        signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
      });
      this.pollEndpointUrl = `${endpointLocation}/subscriptions/0/poll`;
    }

    const pollRes = await this.skypeRequest(this.pollEndpointUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
    const payload = asRecord(await pollRes.json().catch(() => ({})));
    return {
      supported: true,
      events: asArray(payload.eventMessages).map(asRecord),
    };
  }

  resetPollEndpoint(): void {
    this.pollEndpointUrl = null;
  }
}

const sharedTeamsApiClients = new Map<string, TeamsApiClient>();

/**
 * Returns a process-shared TeamsApiClient per tenant so messaging and calling reuse one authz
 * session.
 */
export function getSharedTeamsApiClient(tenantId: string): TeamsApiClient {
  const existing = sharedTeamsApiClients.get(tenantId);
  if (existing !== undefined) return existing;
  const created = new TeamsApiClient(tenantId);
  sharedTeamsApiClients.set(tenantId, created);
  return created;
}
