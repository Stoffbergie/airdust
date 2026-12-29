import type { DustPlace } from "./dustBall.ts";
import type { FirstRunStep } from "./firstRun.ts";

/** How many steps the welcome counts. */
export const STEP_COUNT = 7;
const SYNC_STARTS_AT = 0.72;

interface StepScene {
  readonly dot: number;
  readonly gathered: number;
  readonly place: DustPlace;
}

const BESIDE: DustPlace = { x: 0.73, y: -8, from: "middle", radius: 410 };

const SCENES: Readonly<Record<FirstRunStep, StepScene>> = {
  welcome: { dot: 0, gathered: 0.4, place: { x: 0.5, y: 314, from: "top", radius: 164 } },
  mac: { dot: 1, gathered: 0.48, place: BESIDE },
  switch: { dot: 1, gathered: 0.52, place: BESIDE },
  calendar: { dot: 2, gathered: 0.6, place: BESIDE },
  found: { dot: 3, gathered: 0.66, place: { x: 0.5, y: 1350, from: "top", radius: 640 } },
  whatsapp: { dot: 4, gathered: 0.68, place: BESIDE },
  notify: { dot: 5, gathered: 0.7, place: BESIDE },
  look: { dot: 6, gathered: SYNC_STARTS_AT, place: { x: 0.84, y: 0, from: "middle", radius: 410 } },
  sync: { dot: 7, gathered: SYNC_STARTS_AT, place: { x: 0.5, y: 1290, from: "top", radius: 660 } },
  clear: { dot: 0, gathered: 1, place: { x: 0.5, y: 1050, from: "top", radius: 660 } },
};

/** Where the dust is in a step, and how far it gathered. Bringing everything in does the rest. */
export function readScene(step: FirstRunStep, syncShare: number): StepScene {
  const scene = SCENES[step];
  if (step !== "sync") return scene;
  return { ...scene, gathered: SYNC_STARTS_AT + (1 - SYNC_STARTS_AT) * syncShare };
}
