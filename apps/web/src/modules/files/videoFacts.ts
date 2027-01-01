/** What a video says about itself once its start was read. */
export interface VideoFacts {
  readonly width: number;
  readonly height: number;
  readonly durationMs: number | undefined;
}

/** What was read of videos before, so that one has its shape at once when it is scrolled back to. */
export const knownFacts = new Map<string, VideoFacts>();

export function readVideoFacts(video: HTMLVideoElement): VideoFacts {
  const { videoWidth, videoHeight, duration } = video;
  const durationMs = Number.isFinite(duration) ? duration * 1000 : undefined;
  return { width: videoWidth, height: videoHeight, durationMs };
}
