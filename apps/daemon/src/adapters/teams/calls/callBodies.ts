import type { CallLinks } from "./callLinks.ts";
import type { Meeting } from "./meeting.ts";

const SDP_TYPE = "application/sdp-ngc-1.0";
/** What Teams on the web says that its calls can do. */
const ENDPOINT_CAPABILITIES = 73_463;
const CLIENT_ENDPOINT_CAPABILITIES = 47_150_826;

/** Who is in the call from this side. */
export interface CallSelf {
  readonly id: string;
  readonly displayName: string;
  readonly endpointId: string;
  readonly participantId: string;
  readonly languageId: string;
}

/** What every request about a meeting has in it. */
export interface MeetingRequest {
  readonly meeting: Meeting;
  readonly self: CallSelf;
  readonly links: CallLinks;
}

function describeConversation(links: CallLinks, events: Record<string, string>) {
  return {
    roster: links.roster,
    properties: {
      allowConversationWithoutHost: true,
      enableGroupCallEventMessages: true,
      enableGroupCallUpgradeMessage: false,
      enableGroupCallMeetupGeneration: false,
    },
    links: events,
  };
}

const FIRST_STATE = {
  endpointStateSequenceNumber: 2,
  endpointProperties: {
    additionalEndpointProperties: { infoShownInReportMode: "FullInformation" },
  },
};

export function describeMedia(sdp: string, mediaLegId: string) {
  return { contentType: SDP_TYPE, blob: sdp, mediaLegId };
}

/** Asks where a meeting is held and who is in it, without going in. */
export function describeLookup({ meeting, self, links }: MeetingRequest) {
  return {
    conversationRequest: describeConversation(links, links.lookup),
    participants: { from: self },
    ...meeting,
    ...(meeting.groupChat === null && { meetingPreferences: { shouldResurrect: "resurrect" } }),
    endpointState: FIRST_STATE,
  };
}

/** Asks to be let into a meeting, with sound. */
export function describeJoin(
  { meeting, self, links }: MeetingRequest,
  mediaContent: ReturnType<typeof describeMedia>,
) {
  return {
    conversationRequest: {
      conversationType: null,
      subject: null,
      suppressDialout: true,
      ...describeConversation(links, links.conversation),
    },
    contentSharing: null,
    participants: { from: self, to: [] },
    capabilities: null,
    endpointCapabilities: ENDPOINT_CAPABILITIES,
    clientEndpointCapabilities: CLIENT_ENDPOINT_CAPABILITIES,
    groupContext: null,
    ...meeting,
    endpointState: FIRST_STATE,
    callInvitation: {
      callModalities: ["Audio"],
      replaces: null,
      transferor: null,
      links: links.invitation,
      clientContentForMediaController: links.media,
      mediaContent: { ...mediaContent, mediaDescriptions: { descriptions: [], requestId: 1 } },
    },
  };
}

/** Says that `self` is gone, so the others do not keep seeing them. */
export function describeGoodbye(self: CallSelf) {
  return {
    participants: { from: self },
    conversationTransactionEnd: {
      reason: "noError",
      code: 0,
      phrase: "ConversationEndNoModalityConnected",
    },
    callTransactionEnd: {
      code: 0,
      subCode: 0,
      phrase: "CallEndReasonLocalUserInitiated",
      resultCategories: ["Success"],
    },
  };
}
