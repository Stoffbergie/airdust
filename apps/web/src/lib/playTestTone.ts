const TONE_SECONDS = 0.35;

/** Plays a short tone on one speaker, so the person hears which one it is. */
export async function playTestTone(speakerId: string): Promise<void> {
  const context = new AudioContext();
  try {
    const output = context.createMediaStreamDestination();
    const volume = context.createGain();
    const tone = context.createOscillator();
    tone.frequency.value = 660;
    volume.gain.setValueAtTime(0.12, context.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, context.currentTime + TONE_SECONDS);
    tone.connect(volume).connect(output);
    const player = new Audio();
    player.srcObject = output.stream;
    await player.setSinkId(speakerId);
    await player.play();
    await new Promise((resolve) => {
      tone.addEventListener("ended", resolve);
      tone.start();
      tone.stop(context.currentTime + TONE_SECONDS);
    });
  } finally {
    await context.close();
  }
}
