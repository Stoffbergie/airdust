// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalConsole:off globalTimers:off globalDate:off -- Safe macOS diagnostic probe for Teams WebRTC calling prerequisites and solo epconv handshake.
import * as NodeCrypto from "node:crypto";

import {
  buildAcceptanceAckPayload,
  joinTeamsMeeting,
  leaveTeamsCall,
  postCallControlLink,
  type LocalParticipantIdentity,
  type TrouterCallbackLinks,
} from "../apps/server/src/teams/calling/epconvClient.ts";
import { parseTeamsMeetingLink } from "../apps/server/src/teams/calling/meetingLink.ts";
import { toNgcSdp } from "../apps/server/src/teams/calling/sdpNgc.ts";
import { fetchTrapIceServers } from "../apps/server/src/teams/calling/trapRelay.ts";
import { TrouterClient } from "../apps/server/src/teams/calling/trouterClient.ts";
import { TeamsApiClient } from "../apps/server/src/teams/TeamsApi.ts";
import { discoverTeamsAccounts } from "../apps/server/src/teams/tokenStore.ts";

function parseArgs(argv: ReadonlyArray<string>): {
  readonly region: "global" | "eu";
  readonly joinUrl: string | null;
  readonly probeRegistrar: boolean;
  readonly soloJoin: boolean;
} {
  let region: "global" | "eu" = "global";
  let joinUrl: string | null = null;
  let probeRegistrar = false;
  let soloJoin = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--eu") region = "eu";
    if (arg === "--register") probeRegistrar = true;
    if (arg === "--solo-join") soloJoin = true;
    if (arg === "--join-url" && argv[i + 1]) {
      joinUrl = argv[i + 1] ?? null;
      i += 1;
    }
  }
  return { region, joinUrl, probeRegistrar, soloJoin };
}

function buildProbeSdpOffer(): string {
  const fingerprint = Array.from(NodeCrypto.randomBytes(32))
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join(":");
  const ufrag = NodeCrypto.randomBytes(4).toString("hex");
  const pwd = NodeCrypto.randomBytes(16).toString("hex");
  return toNgcSdp({
    sdp: [
      "v=0",
      `o=- ${Date.now()} 2 IN IP4 127.0.0.1`,
      "s=-",
      "t=0 0",
      "a=group:BUNDLE 0 1",
      "m=audio 9 UDP/TLS/RTP/SAVPF 111",
      "c=IN IP4 0.0.0.0",
      `a=ice-ufrag:${ufrag}`,
      `a=ice-pwd:${pwd}`,
      `a=fingerprint:sha-256 ${fingerprint}`,
      "a=setup:actpass",
      "a=mid:0",
      "a=sendrecv",
      "a=rtcp-mux",
      "a=rtpmap:111 opus/48000/2",
      "a=fmtp:111 minptime=10;useinbandfec=1",
      "a=ssrc:1001001 cname:teamdust-probe",
      "a=candidate:1 1 UDP 2122260223 192.0.2.1 50000 typ host",
      "m=video 9 UDP/TLS/RTP/SAVPF 107 99",
      "c=IN IP4 0.0.0.0",
      `a=ice-ufrag:${ufrag}`,
      `a=ice-pwd:${pwd}`,
      `a=fingerprint:sha-256 ${fingerprint}`,
      "a=setup:actpass",
      "a=mid:1",
      "a=sendrecv",
      "a=rtcp-mux",
      "a=rtpmap:107 H264/90000",
      "a=fmtp:107 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42C02A;sps-pps-idr-in-keyframe=1",
      "a=rtcp-fb:107 nack",
      "a=rtcp-fb:107 nack pli",
      "a=rtcp-fb:107 ccm fir",
      "a=rtcp-fb:107 transport-cc",
      "a=rtpmap:99 rtx/90000",
      "a=fmtp:99 apt=107",
      "a=ssrc:2002002 cname:teamdust-probe",
      "a=candidate:1 1 UDP 2122260223 192.0.2.1 50000 typ host",
    ].join("\r\n"),
  });
}

async function main(): Promise<void> {
  const { region, joinUrl, probeRegistrar, soloJoin } = parseArgs(process.argv.slice(2));
  const accounts = await discoverTeamsAccounts();
  const firstAccount = accounts[0];
  if (firstAccount === undefined) {
    throw new Error("No signed-in Microsoft Teams account found on this Mac.");
  }
  const api = new TeamsApiClient(firstAccount.tenantId);
  const session = await api.ensureSession();
  console.log("[1/3] authz OK", {
    region: session.region,
    hasSelfMri: session.selfMri.length > 0,
    callingConversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
    callingRegistrarUrl: session.regionGtms.callingRegistrarUrl,
  });

  const trap = await fetchTrapIceServers({
    skypeToken: session.skypeToken,
    region: session.region,
  });
  console.log("[2/3] TRAP /trap/tokens OK", {
    tokenCount: trap.tokenCount,
    expiresInSeconds: trap.expiresInSeconds,
    urls: trap.iceServers.flatMap((server) => server.urls),
  });

  const receivedEvents: Array<{
    readonly kind: string;
    readonly url: string;
    readonly keys: ReadonlyArray<string>;
    readonly phrase?: string;
    readonly sdpLines?: ReadonlyArray<string>;
  }> = [];
  let activeCallId: string | null = null;
  let activeParticipantId: string | null = null;
  let activeLocalParticipant: LocalParticipantIdentity | null = null;
  let activeLinks: TrouterCallbackLinks | null = null;
  let leaveUrl: string | null = null;

  const trouter = new TrouterClient({
    skypeToken: session.skypeToken,
    authToken: session.authToken.token,
    region,
    registrarUrl: session.regionGtms.callingRegistrarUrl,
    register: false,
    onEvent: (event) => {
      const payload =
        typeof event.payload === "object" && event.payload !== null
          ? (event.payload as Record<string, unknown>)
          : {};
      const ca = (payload.callAcceptance ??
        payload.mediaAnswer ??
        payload.mediaNegotiation ??
        payload) as Record<string, unknown>;
      const mc = (ca.mediaContent ?? {}) as Record<string, unknown>;
      const blob = typeof mc.blob === "string" ? mc.blob : "";
      if (event.kind === "mediaAnswer" && activeLinks !== null) {
        const caLinks = (ca.links ?? {}) as Record<string, unknown>;
        const ackUrl = typeof caLinks.acknowledgement === "string" ? caLinks.acknowledgement : "";
        if (ackUrl.length > 0) {
          void postCallControlLink({
            skypeToken: session.skypeToken,
            url: ackUrl,
            body: buildAcceptanceAckPayload(activeLinks),
            ...(activeCallId !== null ? { chainId: activeCallId } : {}),
            conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
          })
            .then((res) => console.log("[--solo-join] acceptance ack status", res.status))
            .catch(() => {});
        }
      }
      const safeSdpLines =
        blob.length > 0
          ? blob
              .replace(/\r\n/g, "\n")
              .split("\n")
              .filter((line) => line.length > 0)
              .map((line) => {
                if (line.startsWith("a=ice-pwd:")) return "a=ice-pwd:<redacted>";
                if (line.startsWith("a=fingerprint:")) return "a=fingerprint:<redacted>";
                if (line.startsWith("a=candidate:")) return "a=candidate:<redacted>";
                if (line.startsWith("c=")) return "c=<redacted>";
                if (line.startsWith("o=")) return "o=<redacted>";
                return line;
              })
          : [];
      const endObj = (payload.callEnd ?? payload) as Record<string, unknown>;
      const phrase = typeof endObj.phrase === "string" ? endObj.phrase : undefined;
      receivedEvents.push({
        kind: event.kind,
        url: event.requestUrl.replace(/\/v4\/f\/[^/]+\//, "/v4/f/<tok>/"),
        keys: Object.keys(payload),
        ...(phrase !== undefined ? { phrase } : {}),
        ...(safeSdpLines.length > 0 ? { sdpLines: safeSdpLines } : {}),
      });
      console.log("[trouter event]", event.kind, Object.keys(payload), phrase ?? "");
    },
  });

  try {
    const allocation = await trouter.connect();
    console.log("[3/3] Trouter v4 connected (read-only)", {
      socketio: allocation.socketio,
      surlHost: new URL(allocation.surl).host,
    });

    if (probeRegistrar) {
      try {
        const regResults = await trouter.registerEndpoints();
        console.log("[--register] Registrar POST results", regResults);
      } finally {
        const cleanup = await trouter.unregisterEndpoints();
        console.log("[--register] Registrar DELETE cleanup", cleanup);
      }
    }

    if (soloJoin) {
      const { conversations: existing } = await api.syncConversationsAndTeams(20);
      const reusable = existing.find((c) => c.memberCount <= 1 && c.lastMessageAt === null);
      const threadId = reusable ? reusable.id : await api.createChat({ memberMris: [] });
      const locator = {
        threadId,
        messageId: "0",
        tenantId: session.tenantId,
        organizerId: session.selfMri.replace(/^8:orgid:/, ""),
        meetingType: "scheduled" as const,
      };
      const localParticipant: LocalParticipantIdentity = {
        mri: session.selfMri,
        displayName: "Teamdust Probe",
        endpointId: trouter.endpointId,
      };
      activeLocalParticipant = localParticipant;
      const result = await joinTeamsMeeting({
        skypeToken: session.skypeToken,
        locator,
        localParticipant,
        trouterSurl: allocation.surl,
        sdpOffer: buildProbeSdpOffer(),
        conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
      });
      activeCallId = result.callId;
      activeParticipantId = result.participantId;
      activeLinks = result.links;
      leaveUrl = result.leaveUrl;
      console.log("[--solo-join] epconv response", {
        status: result.status,
        hasController: result.conversationController !== null,
        hasLeaveUrl: result.leaveUrl !== null,
        hasSdpAnswer: result.sdpAnswer !== null,
        rawKeys: Object.keys(result.rawBody),
      });
      await new Promise((resolve) => setTimeout(resolve, 4000));
      console.log("[--solo-join] trouter events received", receivedEvents);
    }

    if (joinUrl !== null) {
      const locator = parseTeamsMeetingLink(joinUrl);
      console.log("[optional] Parsed meetup-join locator", locator);
    }
  } finally {
    if (leaveUrl !== null) {
      const leaveStatus = await leaveTeamsCall({
        skypeToken: session.skypeToken,
        leaveUrl,
        ...(activeLocalParticipant !== null ? { localParticipant: activeLocalParticipant } : {}),
        ...(activeParticipantId !== null ? { participantId: activeParticipantId } : {}),
        ...(activeCallId !== null ? { chainId: activeCallId } : {}),
        conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
      });
      console.log("[cleanup] leaveTeamsCall status", leaveStatus);
    }
    trouter.stop();
  }
}

void main().catch((error: unknown) => {
  console.error("calling-probe failed:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
