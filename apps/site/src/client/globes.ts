import { Globe } from "./Globe.ts";
import { all, drawing } from "./page.ts";

const FIRST_SHARE = 0.34;
const RESTS_AFTER_MS = 80;

/** Starts a ball of dust that people can spin with a mouse or a finger. */
function startSpinnable(canvas: HTMLCanvasElement, globe: Globe): void {
  globe.start();
  let held: PointerEvent | null = null;
  canvas.style.cursor = "grab";
  canvas.style.touchAction = "pan-y";
  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) {
      return;
    }
    held = event;
    globe.hold();
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
  });
  canvas.addEventListener("pointermove", (event) => {
    if (held === null || !event.isPrimary) {
      return;
    }
    globe.turn(
      event.clientX - held.clientX,
      event.clientY - held.clientY,
      event.timeStamp - held.timeStamp,
    );
    held = event;
  });
  const release = (event: PointerEvent) => {
    if (held === null || !event.isPrimary) {
      return;
    }
    globe.letGo(event.timeStamp - held.timeStamp > RESTS_AFTER_MS);
    held = null;
    canvas.style.cursor = "grab";
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
}

export function startEarth(): void {
  const canvas = drawing("#earth");
  startSpinnable(canvas, new Globe(canvas, { nudge: 0.0035 }));
}

export function startOrbit(): void {
  const canvas = drawing("#sys");
  const globe = new Globe(canvas, {
    count: 900,
    radius: innerWidth < 600 ? 0.215 : 0.2,
    dot: 0.0052,
    gathers: false,
    isSolid: true,
    satellites: all(".sys img"),
  });
  startSpinnable(canvas, globe);
}

export function startHorizon(): void {
  const isSmall = innerWidth < 900;
  new Globe(drawing("#horizon"), {
    count: isSmall ? 2600 : 5200,
    radius: 0.62,
    dot: isSmall ? 0.0056 : 0.0042,
    centerY: 0.68,
    spin: 0.000_04,
    gathers: false,
  }).start();
}

/** Starts the ball beside the settled messages and returns a way to fill it. */
export function startPile(): (settledShare: number) => void {
  const isSmall = innerWidth < 600;
  const canvas = drawing("#pile");
  const globe = new Globe(canvas, {
    count: isSmall ? 620 : 1250,
    radius: 0.42,
    dot: isSmall ? 0.0125 : 0.0088,
    sun: isSmall ? -0.45 : 0.45,
    gathers: false,
    share: FIRST_SHARE,
    ghost: isSmall ? 0.42 : 0.24,
  });
  startSpinnable(canvas, globe);
  return (settledShare) => {
    globe.setShare(FIRST_SHARE + (1 - FIRST_SHARE) * settledShare);
  };
}
