// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeCrypto from "node:crypto";

import { asRecord, asString } from "../../jsonValue.ts";
import type { TeamsAuthSession } from "../teamsApi.ts";
import { assertTeamsResponse, pinnedTeamsFetch } from "../teamsHttp.ts";
import type { CallLinks } from "./callLinks.ts";
import type { MeetingPlace } from "./meetingPlace.ts";

const CALLING_CLIENT =
  "SkypeSpaces/1415/26070217343/os=mac; osVer=15; deviceType=computer; browser=chrome; browserVer=136.0.0.0/TsCallingVersion=2026.24.01.6/Ovb=0";
const SDP_TYPE = "application/sdp-ngc-1.0";
/** What a browser in a call can do, as Teams on the web says it. */
const WEB_ENDPOINT_CAPABILITIES = 1095;

/** Who is in the call from this side. */
export interface CallSelf {
  readonly id: string;
  readonly displayName: string;
  readonly endpointId: string;
  readonly participantId: string;
  readonly languageId: string;
}

export function describeMedia(sdp: string) {
  return { contentType: SDP_TYPE, blob: sdp };
}

/** Teams hands out addresses inside its own network, which are reached through its front door. */
function toPublicUrl(session: TeamsAuthSession, url: string): string {
  const { origin } = new URL(session.callService);
  if (new URL(url).hostname.endsWith(".flightproxy.teams.microsoft.com")) return url;
  return url.replace(/^https:\/\//, `${origin}/api/v2/ep/`);
}

/** Posts one step of a call and gives back what Teams says to it. */
export async function postCallStep(
  session: TeamsAuthSession,
  callId: string,
  url: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await pinnedTeamsFetch(
    toPublicUrl(session, url),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Skypetoken": session.skypeToken,
        "X-Microsoft-Skype-Client": CALLING_CLIENT,
        "X-Microsoft-Skype-Chain-Id": callId,
        "X-Microsoft-Skype-Message-Id": NodeCrypto.randomUUID(),
        "ms-teams-ring": "general",
      },
      body: JSON.stringify(body),
    },
    fetch,
  );
  assertTeamsResponse("call", response);
  return asRecord(await response.json().catch(() => ({})));
}

/** What Teams answers when it lets someone into a call. */
export interface JoinedCall {
  readonly leaveUrl: string | undefined;
  readonly acceptance: Record<string, unknown> | undefined;
}

function buildLeaveUrl(controller: string): string | undefined {
  if (controller === "") return undefined;
  const url = new URL(controller);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/leave`;
  return url.href;
}

/** Asks Teams to let `self` into a meeting, with sound. */
export async function joinMeeting(
  session: TeamsAuthSession,
  callId: string,
  request: {
    readonly place: MeetingPlace;
    readonly self: CallSelf;
    readonly links: CallLinks;
    readonly sdp: string;
  },
): Promise<JoinedCall> {
  const { place, self, links, sdp } = request;
  const answer = await postCallStep(session, callId, session.callService, {
    conversationRequest: {
      conversationType: null,
      suppressDialout: true,
      roster: { type: "Delta", rosterUpdate: links.rosterUpdate },
      properties: {
        allowConversationWithoutHost: true,
        enableGroupCallEventMessages: true,
        enableGroupCallUpgradeMessage: true,
      },
      links: links.conversation,
    },
    participants: { from: self },
    capabilities: null,
    endpointCapabilities: WEB_ENDPOINT_CAPABILITIES,
    groupContext: null,
    groupChat: {
      threadId: place.threadId,
      messageId: place.messageId === "0" ? null : place.messageId,
    },
    meetingInfo: {
      meetingType: place.messageId === "0" ? 1 : 2,
      tenantId: place.tenantId,
      organizerId: place.organizerId,
      replyChainMessageId: place.messageId,
    },
    callInvitation: {
      replaces: null,
      transferor: null,
      callModalities: ["Audio"],
      links: links.invitation,
      clientContentForMediaController: links.media,
      mediaContent: describeMedia(sdp),
    },
    debugContent: { callId, participantId: self.participantId },
  });
  const conversation = asRecord(answer["conversation"]);
  const leaveLink = asString(asRecord(conversation["links"] ?? answer["links"])["leave"]);
  const controller = asString(
    conversation["conversationController"] ?? answer["conversationController"],
  );
  return {
    leaveUrl: leaveLink || buildLeaveUrl(controller),
    acceptance:
      answer["callAcceptance"] === undefined ? undefined : asRecord(answer["callAcceptance"]),
  };
}

/** Tells Teams that `self` is gone, so the others do not keep seeing them. */
export async function leaveMeeting(
  session: TeamsAuthSession,
  callId: string,
  leaveUrl: string,
  self: CallSelf,
): Promise<void> {
  await postCallStep(session, callId, leaveUrl, {
    participants: { from: self },
    conversationTransactionEnd: { reason: "noError", code: 0, phrase: "ConversationEnd" },
    callTransactionEnd: { reason: "noError", code: 0, phrase: "CallEnd" },
  });
}
