// @effect-diagnostics globalFetch:off
/** What a video says about itself once its start was read. */
export interface VideoFacts {
  readonly width: number;
  readonly height: number;
  readonly durationMs: number | undefined;
}

/** What was read of videos before, so that one has its shape at once when it is scrolled back to. */
export const knownFacts = new Map<string, VideoFacts>();

/** Whether a video cannot be shown for good, and not only because reading it failed just now. */
export async function isUnshowable(src: string): Promise<boolean> {
  try {
    const res = await fetch(src, { headers: { range: "bytes=0-0" } });
    await res.body?.cancel();
    return res.status < 500;
  } catch {
    return false;
  }
}
