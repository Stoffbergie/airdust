import { type DustPoint, ORBIT_HEIGHT, ORBIT_WIDTH, orbitAngle, spreadDust } from "./dustPoints.ts";
import { isStill, onMotionChange } from "./page.ts";

const FULL_CIRCLE = Math.PI * 2;
const MOST_TILT = 0.9;
const NEARLY_ON_SCREEN = "240px";

export interface GlobeLook {
  readonly count: number;
  /** Sizes are shares of the canvas width. */
  readonly radius: number;
  readonly dot: number;
  readonly centerY?: number;
  /** Turning speed, in radians per millisecond. */
  readonly spin: number;
  /** Extra speed at the start, which wears off. */
  readonly nudge: number;
  /** Where the light comes from: negative is left. */
  readonly sun: number;
  readonly gathers: boolean;
  /** Hides what passes behind the ball. */
  readonly isSolid: boolean;
  /** How much of the dust is there, between 0 and 1. */
  readonly share: number;
  /** How bright the missing dust stays. */
  readonly ghost: number;
  readonly satellites: ReadonlyArray<HTMLElement>;
}

const USUAL_LOOK: GlobeLook = {
  count: 1100,
  radius: 0.39,
  dot: 0.0092,
  spin: 0.000_12,
  nudge: 0,
  sun: -0.45,
  gathers: true,
  isSolid: false,
  share: 1,
  ghost: 0,
  satellites: [],
};

function clamp(value: number, least: number, most: number): number {
  return Math.min(most, Math.max(least, value));
}

/** A ball of dust that can be spun. Once started, it rests while it is off screen. */
export class Globe {
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D | null;
  readonly #look: GlobeLook;
  #points: ReadonlyArray<DustPoint> = [];
  #scale = 1;
  #angle = 0.6;
  #tilt = 0;
  #velocity: number;
  #share: number;
  #wantedShare: number;
  #lastFrame = 0;
  #beganAt = 0;
  #frame = 0;
  #isHeld = false;
  #isNear = false;

  constructor(canvas: HTMLCanvasElement, look: Partial<GlobeLook> = {}) {
    this.#canvas = canvas;
    this.#context = canvas.getContext("2d");
    this.#look = { ...USUAL_LOOK, ...look };
    this.#velocity = this.#look.nudge;
    this.#share = this.#look.share;
    this.#wantedShare = this.#look.share;
  }

  start(): void {
    new IntersectionObserver(
      ([entry]) => {
        this.#isNear = entry?.isIntersecting === true;
        this.#showOrRest();
      },
      { rootMargin: NEARLY_ON_SCREEN },
    ).observe(this.#canvas);
    onMotionChange(() => {
      this.#showOrRest();
    });
  }

  setShare(share: number): void {
    this.#wantedShare = share;
    if (isStill()) {
      this.#share = share;
      this.#draw(this.#lastFrame);
    }
  }

  hold(): void {
    this.#isHeld = true;
    this.#velocity = 0;
  }

  /** Turns the ball under a finger that moved this many pixels. */
  turn(sideways: number, down: number, elapsed: number): void {
    const reach = this.#canvas.clientWidth * this.#look.radius;
    this.#angle -= sideways / reach;
    this.#velocity = sideways / reach / Math.max(8, elapsed);
    this.#tilt = clamp(this.#tilt + down / reach, -MOST_TILT, MOST_TILT);
    if (isStill()) {
      this.#draw(this.#lastFrame);
    }
  }

  /** Lets the ball roll on, unless the finger had already come to rest. */
  letGo(isResting: boolean): void {
    this.#isHeld = false;
    if (isResting) {
      this.#velocity = 0;
    }
  }

  #showOrRest(): void {
    cancelAnimationFrame(this.#frame);
    this.#lastFrame = 0;
    if (!this.#isNear) {
      return;
    }
    if (this.#points.length === 0) {
      this.#points = spreadDust(this.#look.count);
      new ResizeObserver(() => {
        this.#resize();
      }).observe(this.#canvas);
    }
    if (isStill()) {
      this.#share = this.#wantedShare;
      this.#draw(0);
      return;
    }
    this.#frame = requestAnimationFrame(this.#tick);
  }

  #resize(): void {
    this.#scale = Math.min(devicePixelRatio, 2);
    this.#canvas.width = this.#canvas.clientWidth * this.#scale;
    this.#canvas.height = this.#canvas.clientHeight * this.#scale;
    this.#draw(this.#lastFrame);
  }

  readonly #tick = (now: number): void => {
    this.#beganAt ||= now;
    const step = this.#lastFrame === 0 ? 0 : Math.min(50, now - this.#lastFrame);
    this.#lastFrame = now;
    this.#share += clamp(this.#wantedShare - this.#share, step * -0.0005, step * 0.0005);
    if (!this.#isHeld) {
      this.#angle -= step * (this.#look.spin + this.#velocity);
      this.#velocity *= 0.996 ** step;
      this.#tilt *= 0.9992 ** step;
    }
    this.#draw(now);
    this.#frame = requestAnimationFrame(this.#tick);
  };

  #draw(now: number): void {
    const context = this.#context;
    if (context === null) {
      return;
    }
    const { width, height } = this.#canvas;
    const { centerY, radius, isSolid } = this.#look;
    const middleY = centerY === undefined ? height / 2 : width * centerY;
    context.clearRect(0, 0, width, height);
    if (isSolid) {
      context.globalAlpha = 1;
      context.fillStyle = "#000";
      context.beginPath();
      context.arc(width / 2, middleY, radius * width, 0, FULL_CIRCLE);
      context.fill();
    }
    context.fillStyle = "#fff";
    this.#drawDust(context, middleY, this.#beganAt === 0 ? 0 : now - this.#beganAt);
    this.#placeSatellites();
  }

  #drawDust(context: CanvasRenderingContext2D, middleY: number, elapsed: number): void {
    const { width } = this.#canvas;
    const { radius, dot, sun, ghost, gathers } = this.#look;
    const [cosAngle, sinAngle] = [Math.cos(this.#angle), Math.sin(this.#angle)];
    const [cosTilt, sinTilt] = [Math.cos(this.#tilt), Math.sin(this.#tilt)];
    const isGathering = gathers && !isStill();
    for (const point of this.#points) {
      const depth = point.x * sinAngle + point.z * cosAngle;
      const z = point.y * sinTilt + depth * cosTilt;
      if (z < -0.15) {
        continue;
      }
      const x = point.x * cosAngle - point.z * sinAngle;
      const y = point.y * cosTilt - depth * sinTilt;
      const progress = isGathering ? clamp((elapsed - point.delay * 900) / 1500, 0, 1) : 1;
      const present = clamp((this.#share * 1.08 - point.delay) / 0.08, 0, 1);
      const light = Math.max(0, x * sun + y * -0.55 + z * 0.7);
      const reach = radius * width * (1 + (point.stray - 1) * (1 - progress) ** 4);
      context.globalAlpha =
        (0.12 + 0.88 * light) * Math.min(1, progress * 4) * Math.max(ghost, present);
      context.beginPath();
      context.arc(
        width / 2 + x * reach,
        middleY + y * reach,
        width * (0.0014 + light * dot),
        0,
        FULL_CIRCLE,
      );
      context.fill();
    }
  }

  #placeSatellites(): void {
    const { satellites, radius } = this.#look;
    const reach = (this.#canvas.width / this.#scale) * radius;
    for (const [index, element] of satellites.entries()) {
      const around = orbitAngle(index / satellites.length + (this.#angle * 1.4) / FULL_CIRCLE);
      const depth = Math.sin(around);
      const x = Math.cos(around) * ORBIT_WIDTH * reach;
      const y = depth * ORBIT_HEIGHT * reach;
      const size = 0.84 + (depth + 1) * 0.1;
      element.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${size})`;
      element.style.zIndex = depth > 0 ? "3" : "0";
    }
  }
}
