import type { CallPictureKind } from "@airdust/contracts";

/** A camera goes out in three sizes, so that Teams can give everyone the one they have room for. */
const CAMERA_SIZES: Array<RTCRtpEncodingParameters> = [
  { rid: "1", scaleResolutionDownBy: 4 },
  { rid: "2", scaleResolutionDownBy: 2 },
  { rid: "3", scaleResolutionDownBy: 1 },
];
/** The most cameras of others that Teams sends at once. */
export const MOST_CAMERAS = 9;

/**
 * Makes room for pictures in the connection, in the order Teams expects them: the own camera, those
 * of others, and a shared screen. Nothing is sent or decoded over a line until it is used. H.264 is
 * the form of video that Teams mixes and that computers handle in hardware. Gives back the lines of
 * the own pictures.
 */
export function addPictureLines(
  peer: RTCPeerConnection,
): Record<CallPictureKind, RTCRtpTransceiver> {
  const { codecs = [] } = RTCRtpReceiver.getCapabilities("video") ?? {};
  const known = codecs.filter(({ mimeType }) => /^video\/(?:h264|rtx)$/i.test(mimeType));
  const camera = peer.addTransceiver("video", {
    direction: "sendrecv",
    sendEncodings: CAMERA_SIZES,
  });
  const others = Array.from({ length: MOST_CAMERAS }, () =>
    peer.addTransceiver("video", { direction: "recvonly" }),
  );
  const screen = peer.addTransceiver("video", { direction: "sendrecv" });
  for (const line of [camera, ...others, screen]) line.setCodecPreferences(known);
  return { camera, screen };
}
