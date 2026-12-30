// @effect-diagnostics globalFetch:off
const PARTS = 56;
/** Speech keeps its shape at this rate, and a long message stays small in memory. */
const SAMPLE_RATE = 8000;

function sumSquares(samples: Float32Array): number {
  return samples.reduce((sum, value) => sum + value * value, 0);
}

function measureParts(sound: AudioBuffer): ReadonlyArray<number> {
  const channels = Array.from({ length: sound.numberOfChannels }, (_, channel) =>
    sound.getChannelData(channel),
  );
  const startOf = (part: number) => Math.floor((part * sound.length) / PARTS);
  const loudness = Array.from({ length: PARTS }, (_, part) => {
    const [start, end] = [startOf(part), startOf(part + 1)];
    const power = channels.reduce((sum, all) => sum + sumSquares(all.subarray(start, end)), 0);
    return Math.sqrt(power / Math.max(1, end - start));
  });
  const loudest = Math.max(...loudness);
  return loudest === 0 ? loudness : loudness.map((part) => (part / loudest) * 100);
}

/** Reads a whole sound and measures how loud each part of it is, the loudest being 100. */
export async function measureSound(url: string): Promise<ReadonlyArray<number>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The sound could not be read: ${String(response.status)}`);
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  return measureParts(await context.decodeAudioData(await response.arrayBuffer()));
}
