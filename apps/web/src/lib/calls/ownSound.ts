const MAX_BITS_PER_SECOND = 40_000;
const GATHERING_LIMIT_MS = 2500;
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

/** Waits for the addresses this side can be reached at, which go along with the offer. */
export async function gatherAddresses(peer: RTCPeerConnection): Promise<string> {
  if (peer.iceGatheringState !== "complete") {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, GATHERING_LIMIT_MS);
      peer.addEventListener("icegatheringstatechange", () => {
        if (peer.iceGatheringState !== "complete") return;
        window.clearTimeout(timer);
        resolve();
      });
    });
  }
  return peer.localDescription?.sdp ?? "";
}
