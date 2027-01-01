import type { CallRelay } from "@airdust/contracts";

/** A connection whose sound and pictures share one way, through these servers when needed. */
export function createPeer(relays: ReadonlyArray<CallRelay>): RTCPeerConnection {
  return new RTCPeerConnection({
    iceServers: relays.map(({ urls, username = "", credential = "" }) => ({
      urls: [...urls],
      username,
      credential,
    })),
    bundlePolicy: "max-bundle",
  });
}
