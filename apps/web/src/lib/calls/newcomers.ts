// @effect-diagnostics globalDate:off
import type { CallPersonView } from "@airdust/contracts";

import { isSomeoneElse, type LiveCall } from "./callState.ts";

/** Teams can still name some who were there already just after this side came in. */
const SETTLES_MS = 2000;
/** Several who come at once are heard once. */
const QUIET_AFTER_MS = 1500;
const NOTES = [
  { hertz: 587, startsAt: 0 },
  { hertz: 880, startsAt: 0.11 },
];
const NOTE_SECONDS = 0.32;
const VOLUME = 0.09;

let lastPlayedAtMs = 0;

/** Two short rising notes, on the speaker the call uses. */
async function playJoinSound(speakerId: string | undefined): Promise<void> {
  const options: AudioContextOptions & { readonly sinkId: string } = { sinkId: speakerId ?? "" };
  const context = new AudioContext(options);
  try {
    const ends = NOTES.map(({ hertz, startsAt }) => {
      const start = context.currentTime + startsAt;
      const volume = new GainNode(context, { gain: 0 });
      volume.gain.setValueAtTime(VOLUME, start);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + NOTE_SECONDS);
      const note = new OscillatorNode(context, { frequency: hertz });
      note.connect(volume).connect(context.destination);
      note.start(start);
      note.stop(start + NOTE_SECONDS);
      return new Promise((resolve) => note.addEventListener("ended", resolve));
    });
    await Promise.all(ends);
  } finally {
    await context.close();
  }
}

/** Lets the reader hear that someone came into the call they are in. */
export function announceNewcomers(
  call: LiveCall & { readonly enteredAtMs: number },
  people: ReadonlyArray<CallPersonView>,
): void {
  const now = Date.now();
  if (call.status !== "joined" || now - call.enteredAtMs < SETTLES_MS) return;
  const known = new Set(call.people.map(({ id }) => id));
  const hasNewcomer = people.some((person) => isSomeoneElse(person) && !known.has(person.id));
  if (!hasNewcomer || now - lastPlayedAtMs < QUIET_AFTER_MS) return;
  lastPlayedAtMs = now;
  void playJoinSound(call.request.speakerId).catch(() => undefined);
}
