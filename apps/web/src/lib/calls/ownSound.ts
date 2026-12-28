const MAX_BITS_PER_SECOND = 40_000;
const GATHERING_LIMIT_MS = 2500;
const RELAY_LIMIT_MS = 8000;
const LOOK_AGAIN_MS = 50;
const SPOKE_WITHIN_MS = 400;
/** Sixty decibels below the loudest, under which nobody hears a voice. */
const QUIET_LEVEL = 0.001;

/** Opens the microphone, or the usual one when the chosen one is gone. */
export async function openMicrophone(deviceId: string | undefined): Promise<MediaStreamTrack> {
  const cleaning = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const chosen = deviceId === undefined ? {} : { deviceId: { ideal: deviceId } };
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...cleaning, ...chosen } });
  const [track] = stream.getAudioTracks();
  if (track === undefined) throw new Error("There is no microphone");
  return track;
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

function hasEnoughAddresses(peer: RTCPeerConnection, waitedMs: number): boolean {
  if (peer.iceGatheringState === "complete") return true;
  const hasRelay = peer.localDescription?.sdp.includes(" typ relay") === true;
  return waitedMs > (hasRelay ? GATHERING_LIMIT_MS : RELAY_LIMIT_MS);
}

/**
 * Waits for the addresses this side can be reached at, which go along with the offer. The one of a
 * relay gets more time, since some networks leave no other way.
 */
export async function gatherAddresses(peer: RTCPeerConnection): Promise<string> {
  const startedAtMs = performance.now();
  while (!hasEnoughAddresses(peer, performance.now() - startedAtMs)) {
    await new Promise((resolve) => window.setTimeout(resolve, LOOK_AGAIN_MS));
  }
  return peer.localDescription?.sdp ?? "";
}
