import type { CallLinks } from "./callLinks.ts";
import type { Meeting } from "./meeting.ts";

const SDP_TYPE = "application/sdp-ngc-1.0";
/** What Teams on the web says that its calls can do. */
const ENDPOINT_CAPABILITIES = 73_463;
const CLIENT_ENDPOINT_CAPABILITIES = 47_150_826;

/** The lines of the connection that Teams keeps for the own pictures. */
export const OWN_PICTURE_MIDS = { camera: "1", screen: "11" } as const;

/** Who is in the call from this side. */
export interface CallSelf {
  readonly id: string;
  readonly displayName: string;
  readonly endpointId: string;
  readonly participantId: string;
  readonly languageId: string;
}

/** Who asks, and where the news about it goes. */
interface Asker {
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

const FIRST_STATE_NUMBER = 2;
const FIRST_STATE = {
  endpointStateSequenceNumber: FIRST_STATE_NUMBER,
  endpointProperties: {
    additionalEndpointProperties: { infoShownInReportMode: "FullInformation" },
  },
};

export function describeMedia(sdp: string, mediaLegId: string) {
  return { contentType: SDP_TYPE, blob: sdp, mediaLegId };
}

/** Asks where a meeting is held and who is in it, without going in. */
export function describeLookup(meeting: Meeting, { self, links }: Asker) {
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
  meeting: Meeting,
  { self, links }: Asker,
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

/** Tells the others whether `self` is muted. `change` counts the changes, from one. */
export function describeMute(self: CallSelf, isMuted: boolean, change: number) {
  const endpointStateSequenceNumber = FIRST_STATE_NUMBER + change;
  return {
    from: self,
    endpointState: { ...FIRST_STATE, endpointStateSequenceNumber, state: { isMuted } },
  };
}

/** How large a picture may be: in blocks, blocks a second and hundredths of a frame a second. */
export interface PictureLimits {
  readonly "max-fs": number;
  readonly "max-mbps": number;
  readonly "max-fps": number;
}

/** A line of the connection, and whose picture it carries, if anybody's. */
interface PictureRequest {
  readonly mid: string;
  readonly streamId: number | undefined;
  readonly sourceId?: number | undefined;
  readonly limits?: PictureLimits | undefined;
}

const NO_SOURCE = -1;
const NO_LIMITS: PictureLimits = { "max-fs": 920, "max-mbps": 27_600, "max-fps": 3000 };

/** Asks for one picture over one line, or for nothing. `count` counts the requests, from one. */
export function describePictureRequest(request: PictureRequest, count: number) {
  const { mid, streamId, sourceId = NO_SOURCE, limits = NO_LIMITS } = request;
  const controlInfo = {
    sourceId,
    streamMsid: streamId,
    fmtParams: [{ ...limits, "profile-level-id": "64001f" }],
  };
  const control = { controlVideoStreaming: { sequenceNumber: count, controlInfo } };
  return {
    applyChannelParameters: {
      multiChannelParameter: { mids: [mid], mediaParameter: JSON.stringify(control) },
    },
  };
}

/** Tells the meeting where Teams reaches this side, which also keeps it from ending the call. */
export function describeMeetingAddress({ self, links }: Asker) {
  return { participants: { from: self }, roster: links.roster, links: links.conversation };
}

/** Tells the same to the side of Teams that carries the sound. */
export function describeSoundAddress(links: CallLinks) {
  return {
    callParticipantUpdate: {
      links: { ...links.invitation, ...links.accepted },
      clientContentForMediaController: links.media,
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
