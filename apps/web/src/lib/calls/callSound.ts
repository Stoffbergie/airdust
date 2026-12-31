const SPOKE_WITHIN_MS = 400;
/** In decibels below the loudest: under this nobody hears a voice, and above this it is loud. */
const QUIET_DB = -50;
const LOUD_DB = -15;

/** A sound in the call, from 0 for silent to 1 for loud. */
export interface HeardSound {
  readonly id: number;
  readonly loudness: number;
}

/** What is heard at one moment: the own microphone, and everyone else by the id of their sound. */
export interface CallSound {
  readonly own: number;
  readonly others: ReadonlyArray<HeardSound>;
}

export const SILENCE: CallSound = { own: 0, others: [] };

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
 * two only has the other side. Teams leaves out how loud each of them is, so then the sound that
 * came out of the mix says it.
 */
async function readOthers(receiver: RTCRtpReceiver): Promise<ReadonlyArray<HeardSound>> {
  const mixed = receiver.getContributingSources();
  const sources = mixed.length > 0 ? mixed : receiver.getSynchronizationSources();
  const now = performance.now();
  const recent = sources.filter(({ timestamp }) => now - timestamp <= SPOKE_WITHIN_MS);
  if (recent.length === 0) return [];
  const mixLevel = await measureLevel(receiver, "inbound-rtp");
  return recent
    .map(({ source, audioLevel }) => ({
      id: source,
      loudness: toLoudness(audioLevel ?? mixLevel),
    }))
    .filter(({ loudness }) => loudness > 0);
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
