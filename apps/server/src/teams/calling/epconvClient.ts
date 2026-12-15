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
  readonly localParticipantUpdate: string;
  readonly addParticipantSuccess: string;
  readonly addParticipantFailure: string;
  readonly mediaRenegotiation: string;
  readonly mediaAnswer: string;
  readonly controlVideoStreaming: string;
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

export interface JoinMeetingResponse {
  readonly callId: string;
  readonly participantId: string;
  readonly mediaLegId: string;
  readonly status: number;
  readonly conversationController: string | null;
  readonly leaveUrl: string | null;
  readonly sdpAnswer: string | null;
  readonly rawBody: Record<string, unknown>;
}

const ENTERPRISE_EPCONV_URL = "https://api.flightproxy.teams.microsoft.com/api/v2/epconv";
const FLIGHTPROXY_EP_PREFIX = "https://api.flightproxy.teams.microsoft.com/api/v2/ep/";
const TEAMS_CALLING_CLIENT =
  "SkypeSpaces/1415/26070217343/os=mac; osVer=15; deviceType=computer; browser=chrome; browserVer=136.0.0.0/TsCallingVersion=2026.24.01.6/Ovb=0";
const SDP_NGC_CONTENT_TYPE = "application/sdp-ngc-1.0";

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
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
    localParticipantUpdate: `${root}/conv/localParticipantUpdate/`,
    addParticipantSuccess: `${root}/conv/addParticipantSuccess/`,
    addParticipantFailure: `${root}/conv/addParticipantFailure/`,
    mediaRenegotiation: `${root}/media/mediaRenegotiation/`,
    mediaAnswer: `${root}/media/mediaAnswer/`,
    controlVideoStreaming: `${root}/media/controlVideoStreaming/`,
    updateMediaDescriptions: `${root}/media/updateMediaDescriptions/`,
  };
}

/** Rewrites a direct Teams backend controller URL to route through Enterprise Flightproxy. */
export function toFlightproxyUrl(url: string): string {
  if (!url.startsWith("https://")) return url;
  if (url.startsWith("https://api.flightproxy.teams.microsoft.com/")) return url;
  return `${FLIGHTPROXY_EP_PREFIX}${url.slice("https://".length)}`;
}

/** Derives the conversation leave URL from a conversationController URL. */
export function buildConversationLeaveUrl(conversationController: string): string | null {
  if (conversationController.trim().length === 0) return null;
  const proxied = toFlightproxyUrl(conversationController.trim());
  const queryIdx = proxied.indexOf("?");
  if (queryIdx < 0) {
    return `${proxied.replace(/\/+$/, "")}/leave`;
  }
  const base = proxied.slice(0, queryIdx).replace(/\/+$/, "");
  const query = proxied.slice(queryIdx);
  return `${base}/leave${query}`;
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
    conversationRequest: {
      conversationType: "group",
      applicationType: "web",
      suppressDialout: true,
      properties: {
        allowConversationWithoutHost: true,
        enableGroupCallEventMessages: true,
        enableGroupCallUpgradeMessage: true,
      },
      links: {
        conversationEnd: options.links.conversationEnd,
        conversationUpdate: options.links.conversationUpdate,
        localParticipantUpdate: options.links.localParticipantUpdate,
        addParticipantSuccess: options.links.addParticipantSuccess,
        addParticipantFailure: options.links.addParticipantFailure,
      },
      groupContext: {
        threadId: options.locator.threadId,
        messageId: options.locator.messageId,
      },
      meetingInfo: {
        meetingType: options.locator.meetingType === "scheduled" ? 1 : 2,
        tenantId: options.locator.tenantId,
        organizerId: options.locator.organizerId,
        replyChainMessageId: options.locator.messageId,
      },
    },
    callInvitation: {
      callModalities: modalities,
      links: {
        mediaAnswer: options.links.mediaAnswer,
        mediaRenegotiation: options.links.mediaRenegotiation,
        controlVideoStreaming: options.links.controlVideoStreaming,
        updateMediaDescriptions: options.links.updateMediaDescriptions,
      },
      mediaContent: {
        contentType: SDP_NGC_CONTENT_TYPE,
        blob: options.sdpOffer,
        mediaLegId: options.mediaLegId,
      },
    },
    participants: {
      from: participant,
    },
    debugContent: {
      callId: options.callId,
      participantId: options.participantId,
    },
  };
}

/** Builds the attach payload posted while an incoming 1:1 call is ringing. */
export function buildIncomingAttachPayload(options: {
  readonly localParticipant: LocalParticipantIdentity;
  readonly participantId: string;
  readonly conversationController: string;
  readonly links: TrouterCallbackLinks;
}): Record<string, unknown> {
  return {
    endpointCapabilities: {
      modalities: ["Audio", "Video"],
    },
    additionalActions: [
      {
        name: "join",
        url: toFlightproxyUrl(options.conversationController),
        waitForResponse: true,
        input: {
          conversationRequest: {
            applicationType: "web",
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
      links: {
        mediaRenegotiation: options.links.mediaRenegotiation,
        controlVideoStreaming: options.links.controlVideoStreaming,
        updateMediaDescriptions: options.links.updateMediaDescriptions,
      },
      mediaContent: {
        contentType: SDP_NGC_CONTENT_TYPE,
        blob: options.sdpAnswer,
        mediaLegId: options.mediaLegId,
      },
    },
  };
}

/** Posts a Teams meeting join offer to Enterprise Flightproxy epconv. */
export async function joinTeamsMeeting(options: JoinMeetingOptions): Promise<JoinMeetingResponse> {
  const fetchFn = options.fetchImpl ?? fetch;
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

  const response = await fetchFn(options.conversationServiceUrl ?? ENTERPRISE_EPCONV_URL, {
    method: "POST",
    headers: buildCallControlHeaders({
      skypeToken: options.skypeToken,
      chainId: callId,
    }),
    body: JSON.stringify(payload),
  });

  const rawBody = asRecord(await response.json().catch(() => ({})));
  if (!response.ok) {
    throw new Error(
      `Teams epconv join failed (${response.status}): ${JSON.stringify(rawBody).slice(0, 240)}`,
    );
  }

  const conv = asRecord(rawBody.conversation);
  const convLinks = asRecord(conv.links);
  const callAcceptance = asRecord(rawBody.callAcceptance);
  const mediaContent = asRecord(callAcceptance.mediaContent ?? rawBody.mediaContent);
  const conversationController =
    asString(conv.conversationController || rawBody.conversationController).trim() || null;
  const leaveUrl =
    asString(convLinks.leave).trim() ||
    (conversationController ? buildConversationLeaveUrl(conversationController) : null);
  const sdpAnswer = asString(mediaContent.blob).trim() || null;

  return {
    callId,
    participantId,
    mediaLegId,
    status: response.status,
    conversationController,
    leaveUrl,
    sdpAnswer,
    rawBody,
  };
}

/** Leaves an active Teams call or meeting by POSTing the conversation leave link. */
export async function leaveTeamsCall(options: {
  readonly skypeToken: string;
  readonly leaveUrl: string;
  readonly chainId?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<number> {
  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(toFlightproxyUrl(options.leaveUrl), {
    method: "POST",
    headers: buildCallControlHeaders({
      skypeToken: options.skypeToken,
      ...(options.chainId !== undefined ? { chainId: options.chainId } : {}),
    }),
    body: "{}",
  });
  return response.status;
}
