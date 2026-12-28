import { openChosen } from "./openChosen.ts";

const MAX_BITS_PER_SECOND = 40_000;
/** Other addresses that are as quick as the relay still come along. */
const RELAY_SETTLES_MS = 200;
const DIRECT_LIMIT_MS = 3000;
const RELAY_LIMIT_MS = 8000;
const LOOK_AGAIN_MS = 50;
const SPOKE_WITHIN_MS = 400;
/** Sixty decibels below the loudest, under which nobody hears a voice. */
const QUIET_LEVEL = 0.001;

/** Opens the microphone, or the usual one when the chosen one is gone. */
export async function openMicrophone(deviceId: string | undefined): Promise<MediaStreamTrack> {
  const cleaning = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const stream = await openChosen(deviceId, (chosen) => ({ audio: { ...cleaning, ...chosen } }));
  const [track] = stream.getAudioTracks();
  if (track === undefined) throw new Error("There is no microphone");
  return track;
}

/** Finds which device the Mac itself uses now, for telling whether it switched. */
export async function findUsualDevice(kind: MediaDeviceKind): Promise<string | undefined> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const usual = devices.find((device) => device.kind === kind && device.deviceId === "default");
  return usual === undefined ? undefined : `${usual.groupId} ${usual.label}`;
}

/**
 * Leaves out the form that sends every piece of sound twice. Opus itself already repairs what gets
 * lost.
 */
export function preferPlainOpus(transceiver: RTCRtpTransceiver): void {
  const { codecs = [] } = RTCRtpReceiver.getCapabilities("audio") ?? {};
  transceiver.setCodecPreferences(codecs.filter(({ mimeType }) => mimeType !== "audio/red"));
}

/** Keeps the sound small, and ahead of everything else this computer sends. */
export async function limitSound(sender: RTCRtpSender): Promise<void> {
  const parameters = sender.getParameters();
  for (const encoding of parameters.encodings) {
    encoding.maxBitrate = MAX_BITS_PER_SECOND;
    encoding.networkPriority = "high";
  }
  await sender.setParameters(parameters);
}

/**
 * Finds whose sound is heard right now. A meeting names everyone it mixes in, and a call between
 * two only has the other side.
 */
export function findSpeakingSounds(receiver: RTCRtpReceiver): ReadonlyArray<number> {
  if (receiver.track.kind !== "audio") return [];
  const mixed = receiver.getContributingSources();
  const sources = mixed.length > 0 ? mixed : receiver.getSynchronizationSources();
  const now = performance.now();
  return sources
    .filter(({ timestamp }) => now - timestamp <= SPOKE_WITHIN_MS)
    .filter(({ audioLevel }) => (audioLevel ?? 1) > QUIET_LEVEL)
    .map(({ source }) => source);
}

/** Whether an address of this kind goes along: one of a relay, or one seen from the internet. */
export function hasAddress(peer: RTCPeerConnection, kind: "relay" | "srflx"): boolean {
  return peer.localDescription?.sdp.includes(` typ ${kind}`) === true;
}

/**
 * Waits for the addresses this side can be reached at, which go along with the offer. One of a
 * relay is enough. The last ones can take ten seconds on a network that leads nowhere. Without any
 * way out yet the relay gets more time, since some networks leave no other way.
 */
export async function gatherAddresses(peer: RTCPeerConnection): Promise<string> {
  const startedAtMs = performance.now();
  while (peer.iceGatheringState !== "complete" && !hasAddress(peer, "relay")) {
    const limitMs = hasAddress(peer, "srflx") ? DIRECT_LIMIT_MS : RELAY_LIMIT_MS;
    if (performance.now() - startedAtMs > limitMs) break;
    await new Promise((resolve) => window.setTimeout(resolve, LOOK_AGAIN_MS));
  }
  if (peer.iceGatheringState !== "complete") {
    await new Promise((resolve) => window.setTimeout(resolve, RELAY_SETTLES_MS));
  }
  return peer.localDescription?.sdp ?? "";
}
