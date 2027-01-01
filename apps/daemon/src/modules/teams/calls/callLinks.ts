import type { TrouterAddress } from "./TrouterSocket.ts";

const LOOKUP_EVENTS = [
  "conversationEnd",
  "conversationUpdate",
  "localParticipantUpdate",
  "addParticipantSuccess",
  "addParticipantFailure",
  "receiveMessage",
];
const CONVERSATION_EVENTS = [
  ...LOOKUP_EVENTS,
  "addModalitySuccess",
  "addModalityFailure",
  "confirmUnmute",
  "contentSharingUpdate",
  "contentSharingEnd",
];
const INVITATION_EVENTS = ["progress", "mediaAnswer", "acceptance", "redirection", "end"];
const MEDIA_EVENTS = ["controlVideoStreaming", "csrcInfo"];
const ACCEPTED_EVENTS = ["mediaRenegotiation", "updateMediaDescriptions", "controlVideoStreaming"];

/** Where Teams reports on a call. All of it comes in over the one open connection. */
export function buildCallLinks({ inbox, endpointId }: TrouterAddress, callId: string) {
  const root = `${inbox}callAgent/${endpointId}/${callId.slice(0, 8)}`;
  const link = (events: ReadonlyArray<string>): Record<string, string> =>
    Object.fromEntries(events.map((event) => [event, `${root}/${event}/`]));
  return {
    roster: { type: "Delta", rosterUpdate: `${root}/rosterUpdate/` },
    lookup: link(LOOKUP_EVENTS),
    conversation: link(CONVERSATION_EVENTS),
    invitation: link(INVITATION_EVENTS),
    media: link(MEDIA_EVENTS),
    accepted: link(ACCEPTED_EVENTS),
  };
}

export type CallLinks = ReturnType<typeof buildCallLinks>;

/** Which event Teams reports, from the link it reports it to. */
export function readCallEvent(url: string): string {
  return /([^/]+)\/?$/.exec(url.replace(/[?#].*$/, ""))?.[1] ?? "";
}
