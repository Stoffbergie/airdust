// @effect-diagnostics nodeBuiltinImport:off globalFetch:off -- Flightproxy epconv calling control plane adapter.
import * as NodeCrypto from "node:crypto";

import type { ParsedMeetingLocator } from "./meetingLink.ts";

export interface LocalParticipantIdentity {
  readonly mri: string;
  readonly displayName: string;
  readonly endpointId: string;
  readonly participantId?: string;
  readonly languageId?: string;
}

export interface TrouterCallbackLinks {
  readonly conversationEnd: string;
  readonly conversationUpdate: string;
  readonly rosterUpdate: string;
  readonly localParticipantUpdate: string;
  readonly addParticipantSuccess: string;
  readonly addParticipantFailure: string;
  readonly progress: string;
  readonly mediaAnswer: string;
  readonly acceptance: string;
  readonly redirection: string;
  readonly end: string;
  readonly mediaRenegotiation: string;
  readonly controlVideoStreaming: string;
  readonly csrcInfo: string;
  readonly dominantSpeakerInfo: string;
  readonly updateMediaDescriptions: string;
}

export interface JoinMeetingOptions {
  readonly skypeToken: string;
  readonly locator: ParsedMeetingLocator;
  readonly localParticipant: LocalParticipantIdentity;
  readonly trouterSurl: string;
  readonly sdpOffer: string;
  readonly mediaLegId?: string;
  readonly callId?: string;
  readonly modalities?: ReadonlyArray<"Audio" | "Video" | "VideoBasedScreenSharing">;
  readonly conversationServiceUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface StartOneToOneCallOptions {
  readonly skypeToken: string;
  readonly peerMri: string;
  readonly peerDisplayName?: string;
  readonly threadId?: string;
  readonly localParticipant: LocalParticipantIdentity;
  readonly trouterSurl: string;
  readonly sdpOffer: string;
  readonly mediaLegId?: string;
  readonly callId?: string;
  readonly modalities?: ReadonlyArray<"Audio" | "Video">;
  readonly conversationServiceUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface EpconvCallResponse {
  readonly callId: string;
  readonly participantId: string;
  readonly mediaLegId: string;
  readonly links: TrouterCallbackLinks;
  readonly status: number;
  readonly conversationController: string | null;
  readonly leaveUrl: string | null;
  readonly sdpAnswer: string | null;
  readonly rawBody: Record<string, unknown>;
}

const DEFAULT_ENTERPRISE_EPCONV_URL = "https://api.flightproxy.teams.microsoft.com/api/v2/epconv";
const TEAMS_CALLING_CLIENT =
  "SkypeSpaces/1415/26070217343/os=mac; osVer=15; deviceType=computer; browser=chrome; browserVer=136.0.0.0/TsCallingVersion=2026.24.01.6/Ovb=0";
const SDP_NGC_CONTENT_TYPE = "application/sdp-ngc-1.0";
const WEB_ENDPOINT_CAPABILITIES = 1 | 2 | 4 | 64 | 1024;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function flightproxyPrefixFor(conversationServiceUrl: string | undefined): string {
  try {
    const parsed = new URL(conversationServiceUrl || DEFAULT_ENTERPRISE_EPCONV_URL);
    return `${parsed.origin}/api/v2/ep/`;
  } catch {
    return "https://api.flightproxy.teams.microsoft.com/api/v2/ep/";
  }
}

/** Builds the standard Teams calling headers required by Flightproxy and Call Controller endpoints. */
export function buildCallControlHeaders(options: {
  readonly skypeToken: string;
  readonly chainId?: string;
  readonly messageId?: string;
}): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Skypetoken": options.skypeToken,
    "X-Microsoft-Skype-Client": TEAMS_CALLING_CLIENT,
    "X-Microsoft-Skype-Chain-Id": options.chainId ?? NodeCrypto.randomUUID(),
    "X-Microsoft-Skype-Message-Id": options.messageId ?? NodeCrypto.randomUUID(),
    "ms-teams-ring": "general",
  };
}

/** Constructs deterministic Trouter callback URLs rooted at the active Trouter surl. */
export function buildTrouterCallbackLinks(
  trouterSurl: string,
  callAgentId: string,
  callHash: string,
): TrouterCallbackLinks {
  const base = trouterSurl.endsWith("/") ? trouterSurl : `${trouterSurl}/`;
  const root = `${base}callAgent/${callAgentId}/${callHash}`;
  return {
    conversationEnd: `${root}/conv/convEnd/`,
    conversationUpdate: `${root}/conv/convUpdate/`,
    rosterUpdate: `${root}/conv/rosterUpdate/`,
    localParticipantUpdate: `${root}/conv/localParticipantUpdate/`,
    addParticipantSuccess: `${root}/conv/addParticipantSuccess/`,
    addParticipantFailure: `${root}/conv/addParticipantFailure/`,
    progress: `${root}/call/progress/`,
    mediaAnswer: `${root}/call/mediaAnswer/`,
    acceptance: `${root}/call/acceptance/`,
    redirection: `${root}/call/redirection/`,
    end: `${root}/call/end/`,
    mediaRenegotiation: `${root}/media/mediaRenegotiation/`,
    controlVideoStreaming: `${root}/media/controlVideoStreaming/`,
    csrcInfo: `${root}/media/csrcInfo/`,
    dominantSpeakerInfo: `${root}/media/dominantSpeakerInfo/`,
    updateMediaDescriptions: `${root}/media/updateMediaDescriptions/`,
  };
}

/** Rewrites a direct Teams backend controller URL to route through Enterprise Flightproxy. */
export function toFlightproxyUrl(url: string, conversationServiceUrl?: string): string {
  if (!url.startsWith("https://")) return url;
  if (/^https:\/\/api(?:-[a-z]+)?\.flightproxy\.teams\.microsoft\.com\//.test(url)) return url;
  return `${flightproxyPrefixFor(conversationServiceUrl)}${url.slice("https://".length)}`;
}

/** Derives the conversation leave URL from a conversationController URL. */
export function buildConversationLeaveUrl(
  conversationController: string,
  conversationServiceUrl?: string,
): string | null {
  if (conversationController.trim().length === 0) return null;
  const proxied = toFlightproxyUrl(conversationController.trim(), conversationServiceUrl);
  const queryIdx = proxied.indexOf("?");
  if (queryIdx < 0) {
    return `${proxied.replace(/\/+$/, "")}/leave`;
  }
  const base = proxied.slice(0, queryIdx).replace(/\/+$/, "");
  const query = proxied.slice(queryIdx);
  return `${base}/leave${query}`;
}

function buildConversationRequestBase(
  links: TrouterCallbackLinks,
  options: { readonly suppressDialout: boolean },
): Record<string, unknown> {
  return {
    conversationType: null,
    suppressDialout: options.suppressDialout,
    roster: {
      type: "Delta",
      rosterUpdate: links.rosterUpdate,
    },
    properties: {
      allowConversationWithoutHost: true,
      enableGroupCallEventMessages: true,
      enableGroupCallUpgradeMessage: true,
    },
    links: {
      conversationEnd: links.conversationEnd,
      conversationUpdate: links.conversationUpdate,
      localParticipantUpdate: links.localParticipantUpdate,
      addParticipantSuccess: links.addParticipantSuccess,
      addParticipantFailure: links.addParticipantFailure,
    },
  };
}

function buildClientContentForMediaController(links: TrouterCallbackLinks): Record<string, string> {
  return {
    controlVideoStreaming: links.controlVideoStreaming,
    csrcInfo: links.csrcInfo,
    dominantSpeakerInfo: links.dominantSpeakerInfo,
  };
}

/** Builds the epconv POST body for joining a scheduled or channel Teams meeting over WebRTC. */
export function buildMeetingJoinPayload(options: {
  readonly locator: ParsedMeetingLocator;
  readonly localParticipant: LocalParticipantIdentity;
  readonly participantId: string;
  readonly callId: string;
  readonly mediaLegId: string;
  readonly sdpOffer: string;
  readonly links: TrouterCallbackLinks;
  readonly modalities?: ReadonlyArray<"Audio" | "Video" | "VideoBasedScreenSharing">;
}): Record<string, unknown> {
  const modalities = options.modalities ?? ["Audio", "Video"];
  const participant = {
    id: options.localParticipant.mri,
    displayName: options.localParticipant.displayName,
    endpointId: options.localParticipant.endpointId,
    participantId: options.participantId,
    languageId: options.localParticipant.languageId ?? "en-US",
  };

  return {
    conversationRequest: buildConversationRequestBase(options.links, {
      suppressDialout: true,
    }),
    participants: {
      from: participant,
    },
    capabilities: null,
    endpointCapabilities: WEB_ENDPOINT_CAPABILITIES,
    groupContext: null,
    groupChat: {
      threadId: options.locator.threadId,
      messageId: options.locator.messageId === "0" ? null : options.locator.messageId,
    },
    meetingInfo: {
      meetingType: options.locator.meetingType === "scheduled" ? 1 : 2,
      tenantId: options.locator.tenantId,
      organizerId: options.locator.organizerId,
      replyChainMessageId: options.locator.messageId,
    },
    callInvitation: {
      replaces: null,
      transferor: null,
      callModalities: modalities,
      links: {
        progress: options.links.progress,
        mediaAnswer: options.links.mediaAnswer,
        acceptance: options.links.acceptance,
        redirection: options.links.redirection,
        end: options.links.end,
      },
      clientContentForMediaController: buildClientContentForMediaController(options.links),
      mediaContent: {
        contentType: SDP_NGC_CONTENT_TYPE,
        blob: options.sdpOffer,
      },
    },
    debugContent: {
      callId: options.callId,
      participantId: options.participantId,
    },
  };
}

/** Builds the epconv POST body for starting an outgoing 1:1 Teams call. */
export function buildOneToOneCallPayload(options: {
  readonly peerMri: string;
  readonly peerDisplayName?: string;
  readonly threadId?: string;
  readonly localParticipant: LocalParticipantIdentity;
  readonly participantId: string;
  readonly callId: string;
  readonly mediaLegId: string;
  readonly sdpOffer: string;
  readonly links: TrouterCallbackLinks;
  readonly modalities?: ReadonlyArray<"Audio" | "Video">;
}): Record<string, unknown> {
  const modalities = options.modalities ?? ["Audio", "Video"];
  const toEntry: Record<string, unknown> = { id: options.peerMri };
  if (options.peerDisplayName) toEntry.displayName = options.peerDisplayName;

  return {
    conversationRequest: buildConversationRequestBase(options.links, {
      suppressDialout: false,
    }),
    participants: {
      from: {
        id: options.localParticipant.mri,
        displayName: options.localParticipant.displayName,
        endpointId: options.localParticipant.endpointId,
        participantId: options.participantId,
        languageId: options.localParticipant.languageId ?? "en-US",
      },
      to: [toEntry],
    },
    capabilities: null,
    endpointCapabilities: WEB_ENDPOINT_CAPABILITIES,
    groupContext: null,
    groupChat: options.threadId ? { threadId: options.threadId, messageId: null } : null,
    callInvitation: {
      replaces: null,
      transferor: null,
      callModalities: modalities,
      links: {
        progress: options.links.progress,
        mediaAnswer: options.links.mediaAnswer,
        acceptance: options.links.acceptance,
        redirection: options.links.redirection,
        end: options.links.end,
      },
      clientContentForMediaController: buildClientContentForMediaController(options.links),
      mediaContent: {
        contentType: SDP_NGC_CONTENT_TYPE,
        blob: options.sdpOffer,
      },
    },
    debugContent: {
      callId: options.callId,
      participantId: options.participantId,
    },
  };
}

/** Builds the callAcceptanceAcknowledgement payload posted after receiving callAcceptance. */
export function buildAcceptanceAckPayload(links: TrouterCallbackLinks): Record<string, unknown> {
  return {
    callAcceptanceAcknowledgement: {
      links: {
        mediaRenegotiation: links.mediaRenegotiation,
        controlVideoStreaming: links.controlVideoStreaming,
        updateMediaDescriptions: links.updateMediaDescriptions,
      },
    },
  };
}

/** Builds the attach payload posted while an incoming 1:1 call is ringing. */
export function buildIncomingAttachPayload(options: {
  readonly localParticipant: LocalParticipantIdentity;
  readonly participantId: string;
  readonly conversationController: string;
  readonly links: TrouterCallbackLinks;
  readonly conversationServiceUrl?: string;
}): Record<string, unknown> {
  return {
    attach: {
      requireMediaContent: true,
      links: { end: options.links.end },
    },
    capabilities: null,
    endpointCapabilities: WEB_ENDPOINT_CAPABILITIES,
    additionalActions: [
      {
        name: "join",
        url: toFlightproxyUrl(options.conversationController, options.conversationServiceUrl),
        waitForResponse: true,
        input: {
          capabilities: null,
          endpointCapabilities: WEB_ENDPOINT_CAPABILITIES,
          conversationRequest: {
            roster: {
              type: "Delta",
              rosterUpdate: options.links.rosterUpdate,
            },
            links: {
              conversationEnd: options.links.conversationEnd,
              conversationUpdate: options.links.conversationUpdate,
              localParticipantUpdate: options.links.localParticipantUpdate,
              addParticipantSuccess: options.links.addParticipantSuccess,
              addParticipantFailure: options.links.addParticipantFailure,
            },
          },
          participants: {
            from: {
              id: options.localParticipant.mri,
              displayName: options.localParticipant.displayName,
              endpointId: options.localParticipant.endpointId,
              participantId: options.participantId,
              languageId: options.localParticipant.languageId ?? "en-US",
            },
          },
        },
      },
    ],
  };
}

/** Builds the callAcceptance payload containing our SDP answer for an incoming call. */
export function buildIncomingAcceptPayload(options: {
  readonly localParticipant: LocalParticipantIdentity;
  readonly participantId: string;
  readonly mediaLegId: string;
  readonly sdpAnswer: string;
  readonly links: TrouterCallbackLinks;
  readonly modalities?: ReadonlyArray<"Audio" | "Video">;
}): Record<string, unknown> {
  return {
    callAcceptance: {
      acceptedBy: {
        id: options.localParticipant.mri,
        displayName: options.localParticipant.displayName,
        endpointId: options.localParticipant.endpointId,
        participantId: options.participantId,
        languageId: options.localParticipant.languageId ?? "en-US",
      },
      acceptedCallModalities: options.modalities ?? ["Audio", "Video"],
      capabilities: null,
      endpointCapabilities: WEB_ENDPOINT_CAPABILITIES,
      links: {
        mediaRenegotiation: options.links.mediaRenegotiation,
        controlVideoStreaming: options.links.controlVideoStreaming,
        updateMediaDescriptions: options.links.updateMediaDescriptions,
      },
      clientContentForMediaController: buildClientContentForMediaController(options.links),
      mediaContent: {
        contentType: SDP_NGC_CONTENT_TYPE,
        blob: options.sdpAnswer,
      },
    },
  };
}

async function postEpconv(options: {
  readonly skypeToken: string;
  readonly callId: string;
  readonly participantId: string;
  readonly mediaLegId: string;
  readonly links: TrouterCallbackLinks;
  readonly payload: Record<string, unknown>;
  readonly conversationServiceUrl?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<EpconvCallResponse> {
  const fetchFn = options.fetchImpl ?? fetch;
  const serviceUrl = options.conversationServiceUrl ?? DEFAULT_ENTERPRISE_EPCONV_URL;
  const response = await fetchFn(serviceUrl, {
    method: "POST",
    headers: buildCallControlHeaders({
      skypeToken: options.skypeToken,
      chainId: options.callId,
    }),
    body: JSON.stringify(options.payload),
  });

  const rawBody = asRecord(await response.json().catch(() => ({})));
  if (!response.ok) {
    throw new Error(
      `Teams epconv request failed (${response.status}): ${JSON.stringify(rawBody).slice(0, 280)}`,
    );
  }

  const conv = asRecord(rawBody.conversation);
  const convLinks = asRecord(conv.links ?? rawBody.links);
  const callAcceptance = asRecord(rawBody.callAcceptance);
  const mediaContent = asRecord(callAcceptance.mediaContent ?? rawBody.mediaContent);
  const conversationController =
    asString(conv.conversationController || rawBody.conversationController).trim() || null;
  const leaveUrl =
    asString(convLinks.leave).trim() ||
    (conversationController ? buildConversationLeaveUrl(conversationController, serviceUrl) : null);
  const sdpAnswer = asString(mediaContent.blob).trim() || null;

  return {
    callId: options.callId,
    participantId: options.participantId,
    mediaLegId: options.mediaLegId,
    links: options.links,
    status: response.status,
    conversationController,
    leaveUrl,
    sdpAnswer,
    rawBody,
  };
}

/** Posts a Teams meeting join offer to Enterprise Flightproxy epconv. */
export async function joinTeamsMeeting(options: JoinMeetingOptions): Promise<EpconvCallResponse> {
  const callId = options.callId ?? NodeCrypto.randomUUID();
  const participantId = options.localParticipant.participantId ?? NodeCrypto.randomUUID();
  const mediaLegId = options.mediaLegId ?? NodeCrypto.randomBytes(8).toString("hex").toUpperCase();
  const callHash = NodeCrypto.createHash("sha256").update(callId).digest("hex").slice(0, 8);
  const links = buildTrouterCallbackLinks(
    options.trouterSurl,
    options.localParticipant.endpointId,
    callHash,
  );
  const payload = buildMeetingJoinPayload({
    locator: options.locator,
    localParticipant: options.localParticipant,
    participantId,
    callId,
    mediaLegId,
    sdpOffer: options.sdpOffer,
    links,
    ...(options.modalities !== undefined ? { modalities: options.modalities } : {}),
  });

  return postEpconv({
    skypeToken: options.skypeToken,
    callId,
    participantId,
    mediaLegId,
    links,
    payload,
    ...(options.conversationServiceUrl !== undefined
      ? { conversationServiceUrl: options.conversationServiceUrl }
      : {}),
    ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
  });
}

/** Starts an outgoing 1:1 Teams call via Enterprise Flightproxy epconv. */
export async function startOneToOneCall(
  options: StartOneToOneCallOptions,
): Promise<EpconvCallResponse> {
  const callId = options.callId ?? NodeCrypto.randomUUID();
  const participantId = options.localParticipant.participantId ?? NodeCrypto.randomUUID();
  const mediaLegId = options.mediaLegId ?? NodeCrypto.randomBytes(8).toString("hex").toUpperCase();
  const callHash = NodeCrypto.createHash("sha256").update(callId).digest("hex").slice(0, 8);
  const links = buildTrouterCallbackLinks(
    options.trouterSurl,
    options.localParticipant.endpointId,
    callHash,
  );
  const payload = buildOneToOneCallPayload({
    peerMri: options.peerMri,
    ...(options.peerDisplayName !== undefined ? { peerDisplayName: options.peerDisplayName } : {}),
    ...(options.threadId !== undefined ? { threadId: options.threadId } : {}),
    localParticipant: options.localParticipant,
    participantId,
    callId,
    mediaLegId,
    sdpOffer: options.sdpOffer,
    links,
    ...(options.modalities !== undefined ? { modalities: options.modalities } : {}),
  });

  return postEpconv({
    skypeToken: options.skypeToken,
    callId,
    participantId,
    mediaLegId,
    links,
    payload,
    ...(options.conversationServiceUrl !== undefined
      ? { conversationServiceUrl: options.conversationServiceUrl }
      : {}),
    ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
  });
}

/** Sends a JSON control action (attach, progress, accept, reject, renegotiation answer, ack) to a Teams call link. */
export async function postCallControlLink(options: {
  readonly skypeToken: string;
  readonly url: string;
  readonly body: Record<string, unknown>;
  readonly chainId?: string;
  readonly conversationServiceUrl?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(toFlightproxyUrl(options.url, options.conversationServiceUrl), {
    method: "POST",
    headers: buildCallControlHeaders({
      skypeToken: options.skypeToken,
      ...(options.chainId !== undefined ? { chainId: options.chainId } : {}),
    }),
    body: JSON.stringify(options.body),
  });
  const body = asRecord(await response.json().catch(() => ({})));
  return { status: response.status, body };
}

/** Leaves an active Teams call or meeting by POSTing the conversation leave link. */
export async function leaveTeamsCall(options: {
  readonly skypeToken: string;
  readonly leaveUrl: string;
  readonly localParticipant?: LocalParticipantIdentity;
  readonly participantId?: string;
  readonly chainId?: string;
  readonly conversationServiceUrl?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<number> {
  const fetchFn = options.fetchImpl ?? fetch;
  const payload =
    options.localParticipant !== undefined
      ? {
          participants: {
            from: {
              id: options.localParticipant.mri,
              displayName: options.localParticipant.displayName,
              endpointId: options.localParticipant.endpointId,
              participantId: options.participantId ?? options.localParticipant.participantId ?? "",
              languageId: options.localParticipant.languageId ?? "en-US",
            },
          },
          conversationTransactionEnd: {
            reason: "noError",
            code: 0,
            phrase: "ConversationEnd",
          },
          callTransactionEnd: {
            reason: "noError",
            code: 0,
            phrase: "CallEnd",
          },
        }
      : {};
  const response = await fetchFn(
    toFlightproxyUrl(options.leaveUrl, options.conversationServiceUrl),
    {
      method: "POST",
      headers: buildCallControlHeaders({
        skypeToken: options.skypeToken,
        ...(options.chainId !== undefined ? { chainId: options.chainId } : {}),
      }),
      body: JSON.stringify(payload),
    },
  );
  return response.status;
}
