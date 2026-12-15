// @effect-diagnostics globalFetch:off globalDate:off -- HTTP adapter boundary for Microsoft Teams internal endpoints.
import type {
  ActivityItem,
  Availability,
  CalendarEvent,
  Conversation,
  MeetingRsvpAction,
  Message,
  MessageMention,
  PresenceInfo,
  SettableAvailability,
  Team,
  UserProfile,
} from "@teamdust/contracts";
import { canonicalMri, displayNameFromUpn } from "@teamdust/shared/avatarMri";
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
import { getAuthTokenForTenant, type ExtractedToken } from "./tokenStore.ts";

const AUTHZ_URL = "https://teams.microsoft.com/api/authsvc/v1.0/authz";
const DEFAULT_AMS_URL = "https://api.asm.skype.com";
const DEFAULT_REGISTRAR_URL = "https://teams.microsoft.com/registrar/prod/V2/registrations";
const TEAMS_WEB_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface RegionGtms {
  readonly chatService: string;
  readonly middleTier: string;
  readonly unifiedPresence: string;
  readonly ams: string;
  readonly csa: string;
}

export interface TeamsAuthSession {
  readonly tenantId: string;
  readonly upn: string;
  readonly skypeId: string;
  readonly selfMri: string;
  readonly authToken: ExtractedToken;
  readonly skypeToken: string;
  readonly skypeExpiresAtMs: number;
  readonly regionGtms: RegionGtms;
}

export interface TeamsConversationSyncResult {
  readonly conversations: ReadonlyArray<Conversation>;
  readonly readReceiptsByConversation: ReadonlyMap<string, ReadonlyArray<ReadReceiptInput>>;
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

/** HTTP client for Microsoft Teams internal CSA, Chat Service, Middle Tier, and Presence APIs. */
export class TeamsApiClient {
  private readonly requestedTenantId: string | null | undefined;
  private session: TeamsAuthSession | null = null;
  private pollEndpointUrl: string | null = null;

  constructor(requestedTenantId?: string | null) {
    this.requestedTenantId = requestedTenantId;
  }

  async ensureSession(): Promise<TeamsAuthSession> {
    if (this.session !== null && this.session.skypeExpiresAtMs - Date.now() > 60_000) {
      return this.session;
    }
    const authToken = getAuthTokenForTenant(this.requestedTenantId);
    if (authToken === null) {
      throw new Error("No valid Teams authtoken found in local Teams 2 cookies.");
    }
    const response = await fetch(AUTHZ_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken.token}`,
        "ms-teams-authz-type": "TokenRefresh",
        "User-Agent": TEAMS_WEB_UA,
      },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Teams authz failed (${response.status}): ${body.slice(0, 200)}`);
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
    const unifiedPresence =
      asString(rawRegion.unifiedPresence) || "https://presence.teams.microsoft.com";
    const ams = asString(rawRegion.ams) || DEFAULT_AMS_URL;
    const csa =
      asString(rawRegion.teamsAndChannelsProvisioningService) || "https://teams.microsoft.com";
    const skypeId = authToken.skypeId ?? "";
    const selfMri = canonicalMri(skypeId.startsWith("8:") ? skypeId : `8:${skypeId}`);

    this.session = {
      tenantId: authToken.tenantId ?? "default",
      upn: authToken.upn ?? "",
      skypeId,
      selfMri,
      authToken,
      skypeToken,
      skypeExpiresAtMs: Date.now() + expiresInSeconds * 1000,
      regionGtms: { chatService, middleTier, unifiedPresence, ams, csa },
    };
    return this.session;
  }

  private async skypeRequest(url: string, init?: RequestInit): Promise<Response> {
    const session = await this.ensureSession();
    const response = await fetch(url, {
      ...init,
      headers: {
        Authentication: `skypetoken=${session.skypeToken}`,
        "User-Agent": TEAMS_WEB_UA,
        ...init?.headers,
      },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Teams request failed (${response.status}): ${body.slice(0, 200)}`);
    }
    return response;
  }

  private async bearerRequest(url: string, init?: RequestInit): Promise<Response> {
    const session = await this.ensureSession();
    const response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${session.authToken.token}`,
        "User-Agent": TEAMS_WEB_UA,
        ...init?.headers,
      },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Teams bearer request failed (${response.status}): ${body.slice(0, 200)}`);
    }
    return response;
  }

  async listConversationsWithReceipts(pageSize = 80): Promise<TeamsConversationSyncResult> {
    const session = await this.ensureSession();
    const url = `${session.regionGtms.chatService}/v1/users/ME/conversations?view=msnp24Equivalent&pageSize=${pageSize}&startTime=0`;
    const response = await this.skypeRequest(url);
    const data = asRecord(await response.json());
    const conversations: Array<Conversation> = [];
    const readReceiptsByConversation = new Map<string, ReadonlyArray<ReadReceiptInput>>();

    for (const rawItem of asArray(data.conversations)) {
      const item = asRecord(rawItem);
      const id = asString(item.id).trim();
      if (id.length === 0 || isSystemNoiseConversation(id)) continue;
      const threadProps = asRecord(item.threadProperties);
      const props = asRecord(item.properties);
      const lastMessage = asRecord(item.lastMessage);
      const kind = classifyConversationKind({
        id,
        threadType: asString(threadProps.threadType),
      });
      const topic = asString(threadProps.topic).trim();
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
      const title =
        topic ||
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

      conversations.push({
        id,
        tenantId: session.tenantId,
        kind,
        title,
        teamId: asString(threadProps.spaceThreadId || threadProps.groupId).trim() || null,
        teamName: null,
        channelName: kind === "channel" ? topic || title : null,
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
        otherMri: kind === "dm" ? (otherMember?.mri ?? null) : null,
        consumptionHorizon: horizon,
      });
    }
    return { conversations, readReceiptsByConversation };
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

  /** Registers a Trouter signaling URL (`surl`) so Teams pushes real-time chat events over WebSocket. */
  async registerTrouterEndpoint(options: {
    readonly surl: string;
    readonly epid: string;
    readonly ttlSeconds?: number;
  }): Promise<void> {
    const session = await this.ensureSession();
    const ttl = Math.max(300, Math.min(options.ttlSeconds ?? 86_400, 86_400));
    const registrarRes = await fetch(DEFAULT_REGISTRAR_URL, {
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

    const clientMessageId = String(Date.now());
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
    const createResponse = await fetch(`${amsBase}/v1/objects`, {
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
    const uploadResponse = await fetch(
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

  async listTeamsAndChannels(): Promise<ReadonlyArray<Team>> {
    const session = await this.ensureSession();
    const url = `${session.regionGtms.csa}/api/csa/api/v1/teams/users/me?isPrefetch=false&enableMembershipSummary=true`;
    const response = await this.bearerRequest(url, {
      headers: {
        "x-skypetoken": session.skypeToken,
      },
    });
    const payload = asRecord(await response.json());
    const teams: Array<Team> = [];
    for (const rawTeam of asArray(payload.teams)) {
      const team = asRecord(rawTeam);
      const teamId = asString(team.id).trim();
      if (teamId.length === 0) continue;
      const channels = asArray(team.channels)
        .map((rawChan) => {
          const chan = asRecord(rawChan);
          const id = asString(chan.id).trim();
          if (id.length === 0) return null;
          return {
            id,
            teamId,
            tenantId: session.tenantId,
            name: asString(chan.displayName).trim() || "General",
            description: asString(chan.description).trim() || null,
            isGeneral: Boolean(chan.isGeneral) || asString(chan.displayName) === "General",
            isFavorite: Boolean(chan.isFavorite),
            unreadCount: 0,
            lastMessageAt: asString(chan.lastMessageTime).trim() || null,
          };
        })
        .filter((chan): chan is NonNullable<typeof chan> => chan !== null);
      teams.push({
        id: teamId,
        tenantId: session.tenantId,
        name: asString(team.displayName).trim() || "Team",
        description: asString(team.description).trim() || null,
        channels,
      });
    }
    return teams;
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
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

  async getPresence(userMris: ReadonlyArray<string>): Promise<ReadonlyArray<PresenceInfo>> {
    if (userMris.length === 0) return [];
    const session = await this.ensureSession();
    const url = `${session.regionGtms.unifiedPresence}/v1/presence/getpresence`;
    const response = await this.bearerRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(userMris.map((mri) => ({ mri }))),
    });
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
    const session = await this.ensureSession();
    const url = `${session.regionGtms.unifiedPresence}/v1/me/forceavailability/`;
    await this.bearerRequest(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ availability }),
    });
  }

  /** Opens or reuses a Teams Chat Service long-poll subscription endpoint and fetches the next event batch. */
  async pollEvents(): Promise<ReadonlyArray<Record<string, unknown>>> {
    const session = await this.ensureSession();
    if (this.pollEndpointUrl === null) {
      const endpointRes = await this.skypeRequest(
        `${session.regionGtms.chatService}/v1/users/ME/endpoints`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpointFeatures: "Agent" }),
        },
      );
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
      });
      this.pollEndpointUrl = `${endpointLocation}/subscriptions/0/poll`;
    }

    const pollRes = await this.skypeRequest(this.pollEndpointUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const payload = asRecord(await pollRes.json().catch(() => ({})));
    return asArray(payload.eventMessages).map(asRecord);
  }

  resetPollEndpoint(): void {
    this.pollEndpointUrl = null;
  }
}
