let playing: HTMLMediaElement | undefined;
let latestToken = 0;

/** Marks the newest playback choice and pauses whatever was playing before. */
export function requestPlay(): number {
  latestToken += 1;
  playing?.pause();
  playing = undefined;
  return latestToken;
}

/** Stops the sound or video that was playing, or pauses this one if superseded while buffering. */
export function playAlone(media: HTMLMediaElement, token?: number): void {
  if (token !== undefined && token !== latestToken) {
    media.pause();
    return;
  }
  if (token === undefined) latestToken += 1;
  if (playing !== media) playing?.pause();
  playing = media;
}

/** Stops this sound or video and forgets it if it was the active one. */
export function stopPlaying(media: HTMLMediaElement | null): void {
  if (media === null) return;
  media.pause();
  if (playing === media) playing = undefined;
}

/** A length of time the way a player shows it, such as `0:24`. */
export function formatPlayTime(durationMs: number): string {
  const seconds = Math.round(durationMs / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = String(seconds % 60).padStart(2, "0");
  if (hours === 0) return `${String(minutes)}:${rest}`;
  return `${String(hours)}:${String(minutes).padStart(2, "0")}:${rest}`;
}
