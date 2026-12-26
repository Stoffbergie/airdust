const TONE_SECONDS = 0.35;

let activeRun = 0;
let stopActive: (() => void) | undefined;

/** Stops any speaker test tone that is routing or playing right now. */
export function stopTestTone(): void {
  activeRun += 1;
  const stop = stopActive;
  stopActive = undefined;
  stop?.();
}

/** Plays a short tone on one speaker, so the person hears which one it is. */
export async function playTestTone(speakerId: string): Promise<void> {
  stopTestTone();
  const run = activeRun;
  const context = new AudioContext();
  const player = new Audio();
  let finish: (() => void) | undefined;
  const cleanup = () => {
    player.pause();
    player.srcObject = null;
    finish?.();
  };
  stopActive = cleanup;
  try {
    const output = context.createMediaStreamDestination();
    const volume = context.createGain();
    const tone = context.createOscillator();
    tone.frequency.value = 660;
    tone.connect(volume).connect(output);
    player.srcObject = output.stream;
    await player.setSinkId(speakerId);
    if (run !== activeRun) return;
    await player.play();
    if (run !== activeRun) return;
    const start = context.currentTime;
    volume.gain.setValueAtTime(0.12, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + TONE_SECONDS);
    await new Promise<void>((resolve) => {
      finish = resolve;
      tone.addEventListener("ended", () => resolve());
      tone.start(start);
      tone.stop(start + TONE_SECONDS);
    });
  } finally {
    if (stopActive === cleanup) stopActive = undefined;
    player.pause();
    player.srcObject = null;
    await context.close();
  }
}
