/** Something is let go of at a distance from its place, and comes to rest there. */
interface Push {
  readonly distance: number;
  /** How long it has been on its way. */
  readonly ageMs: number;
  readonly durationMs: number;
}

interface Slide {
  readonly animation: Animation;
  readonly pushes: ReadonlyArray<Push>;
}

const SAMPLE_MS = 12;
const slides = new WeakMap<HTMLElement, Slide>();

/** Answers at once and comes to rest long and softly, for an animation with a beginning and an end. */
export const GLIDE_EASING = "cubic-bezier(.22, .9, .24, 1)";

/** How much of a distance is left after part of the time, which follows `GLIDE_EASING` closely. */
function readRest(part: number): number {
  return (1 - Math.min(part, 1)) ** 5;
}

function readLeft({ distance, ageMs, durationMs }: Push, afterMs: number): number {
  return distance * readRest((ageMs + afterMs) / durationMs);
}

/** What is still to go, as it is at this moment. */
function readPushes(element: HTMLElement): ReadonlyArray<Push> {
  const slide = slides.get(element);
  if (slide === undefined) return [];
  const passedMs = Number(slide.animation.currentTime ?? 0);
  return slide.pushes
    .map((push) => ({ ...push, ageMs: push.ageMs + passedMs }))
    .filter(({ ageMs, durationMs }) => ageMs < durationMs);
}

function play(element: HTMLElement, pushes: ReadonlyArray<Push>): void {
  slides.get(element)?.animation.cancel();
  slides.delete(element);
  if (pushes.length === 0) return;
  const duration = Math.max(...pushes.map(({ ageMs, durationMs }) => durationMs - ageMs));
  const samples = Math.ceil(duration / SAMPLE_MS);
  const frames = Array.from({ length: samples + 1 }, (_, sample) => {
    const afterMs = (duration * sample) / samples;
    const left = pushes.reduce((sum, push) => sum + readLeft(push, afterMs), 0);
    return { transform: `translateY(${left.toFixed(2)}px)` };
  });
  slides.set(element, { animation: element.animate(frames, { duration }), pushes });
}

/**
 * Lets an element go at a distance from its place. What it was still doing goes on underneath, so
 * that it keeps its speed.
 */
export function slide(element: HTMLElement, distance: number, durationMs: number): void {
  if (Math.abs(distance) < 0.5) return;
  play(element, [...readPushes(element), { distance, ageMs: 0, durationMs }]);
}

/** Has an element move just as another one does. */
export function slideAlong(element: HTMLElement, other: HTMLElement | undefined): void {
  if (other !== undefined) play(element, readPushes(other));
}

export function stopSliding(element: HTMLElement): void {
  play(element, []);
}
