const SPOKE_WITHIN_MS = 400;
/** In decibels below the loudest: under this nobody hears a voice, and above this it is loud. */
const QUIET_DB = -50;
const LOUD_DB = -15;

/** How loud the call is at one moment, from 0 for silent to 1 for loud. */
export interface CallSound {
  /** The own microphone. */
  readonly own: number;
  /** Everyone else, by the id of their sound. */
  readonly others: ReadonlyMap<number, number>;
}

export const SILENCE: CallSound = { own: 0, others: new Map() };

function toLoudness(level: number): number {
  if (level <= 0) return 0;
  const share = (20 * Math.log10(level) - QUIET_DB) / (LOUD_DB - QUIET_DB);
  return Math.min(1, Math.max(0, share));
}

async function measureLevel(
  line: RTCRtpSender | RTCRtpReceiver,
  type: "media-source" | "inbound-rtp",
): Promise<number> {
  const reports = new Map<string, { type: string; audioLevel?: number }>(await line.getStats());
  return [...reports.values()].find((report) => report.type === type)?.audioLevel ?? 0;
}

/**
 * Finds whose sound is heard right now. A meeting names everyone it mixes in, and a call between
 * two only has the other side. The browser also keeps who spoke before, with an older time. Teams
 * leaves out how loud each of them is, so then the sound that came out of the mix says it.
 */
async function readOthers(receiver: RTCRtpReceiver): Promise<ReadonlyMap<number, number>> {
  const mixed = receiver.getContributingSources();
  const sources = mixed.length > 0 ? mixed : receiver.getSynchronizationSources();
  const newest = Math.max(0, ...sources.map(({ timestamp }) => timestamp));
  const now = performance.timeOrigin + performance.now();
  if (now - newest > SPOKE_WITHIN_MS) return new Map();
  const heard = sources.filter(({ timestamp }) => timestamp === newest);
  const mixLevel = await measureLevel(receiver, "inbound-rtp");
  return new Map(
    heard.map(({ source, audioLevel }) => [source, toLoudness(audioLevel ?? mixLevel)]),
  );
}

/** Reads how loud everyone in the call is right now. The sound is the first line of a call. */
export async function readCallSound(peer: RTCPeerConnection): Promise<CallSound> {
  const [line] = peer.getTransceivers();
  if (line === undefined) return SILENCE;
  const [level, others] = await Promise.all([
    measureLevel(line.sender, "media-source"),
    readOthers(line.receiver),
  ]);
  return { own: toLoudness(level), others };
}
