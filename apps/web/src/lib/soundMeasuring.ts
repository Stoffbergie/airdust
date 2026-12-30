// @effect-diagnostics globalFetch:off
const PARTS = 56;
/** Speech keeps its shape at this rate, and a long message stays small in memory. */
const SAMPLE_RATE = 8000;

function measureParts(samples: Float32Array): ReadonlyArray<number> {
  const partLength = Math.max(1, Math.ceil(samples.length / PARTS));
  return Array.from({ length: PARTS }, (_, part) => {
    const values = samples.subarray(part * partLength, (part + 1) * partLength);
    const power = values.reduce((sum, value) => sum + value * value, 0);
    return values.length === 0 ? 0 : Math.sqrt(power / values.length) * 100;
  });
}

/** Reads a whole sound and measures how loud each part of it is. */
export async function measureSound(url: string): Promise<ReadonlyArray<number>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The sound could not be read: ${String(response.status)}`);
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const sound = await context.decodeAudioData(await response.arrayBuffer());
  return measureParts(sound.getChannelData(0));
}
