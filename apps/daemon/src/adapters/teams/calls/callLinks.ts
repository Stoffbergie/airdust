import type { TrouterAddress } from "./TrouterSocket.ts";

/** Where Teams reports on a call. All of it comes in over the one open connection. */
export function buildCallLinks({ inbox, endpointId }: TrouterAddress, callId: string) {
  const root = `${inbox}callAgent/${endpointId}/${callId.slice(0, 8)}`;
  return {
    conversation: {
      conversationEnd: `${root}/conv/convEnd/`,
      conversationUpdate: `${root}/conv/convUpdate/`,
      localParticipantUpdate: `${root}/conv/localParticipantUpdate/`,
      addParticipantSuccess: `${root}/conv/addParticipantSuccess/`,
      addParticipantFailure: `${root}/conv/addParticipantFailure/`,
    },
    rosterUpdate: `${root}/conv/rosterUpdate/`,
    invitation: {
      progress: `${root}/call/progress/`,
      mediaAnswer: `${root}/call/mediaAnswer/`,
      acceptance: `${root}/call/acceptance/`,
      redirection: `${root}/call/redirection/`,
      end: `${root}/call/end/`,
    },
    media: {
      controlVideoStreaming: `${root}/media/controlVideoStreaming/`,
      csrcInfo: `${root}/media/csrcInfo/`,
      dominantSpeakerInfo: `${root}/media/dominantSpeakerInfo/`,
    },
    accepted: {
      mediaRenegotiation: `${root}/media/mediaRenegotiation/`,
      controlVideoStreaming: `${root}/media/controlVideoStreaming/`,
      updateMediaDescriptions: `${root}/media/updateMediaDescriptions/`,
    },
  };
}

export type CallLinks = ReturnType<typeof buildCallLinks>;
