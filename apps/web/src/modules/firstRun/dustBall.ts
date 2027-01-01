import { type DustSpeck, spreadDust } from "./dustSpecks.ts";

const FULL_CIRCLE = Math.PI * 2;
const SPECK_COUNT = 3600;
const SPIN_PER_MS = 0.000_07;
const MOVE_MS = 520;
const ARRIVED_AT = 0.0005;
const GATHER_PER_MS = 0.000_45;
const JOINING = 0.22;
/** How far a loose speck floats to either side, as a share of the width of the window. */
const SWAY = 0.03;
const HIDDEN_BEHIND = -0.12;
/** In the unit of the design: where the words beside the ball end. */
const WORDS_END = 590;
const DESIGN_WIDTH = 1440;
const DESIGN_HEIGHT = 900;

/** Where the ball is. Its height and radius are in the unit of the design, like the page itself. */
export interface DustPlace {
  /** A share of the width of the window. */
  readonly x: number;
  readonly y: number;
  /** What `y` counts from, which is where the content beside the ball stands as well. */
  readonly from: "top" | "middle";
  readonly radius: number;
}

interface DustSpot {
  x: number;
  y: number;
  reach: number;
}

/** A move from one place to another. A new move can start before the last one is finished. */
interface Glide {
  readonly from: DustPlace;
  readonly to: DustPlace;
  /** The share of the way that is left, from 1 to 0. */
  readonly left: number;
}

function clamp(value: number, least: number, most: number): number {
  return Math.min(most, Math.max(least, value));
}

function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

/** A ball that gathers the dust floating in the window, a little more with every step. */
export class DustBall {
  readonly #canvas: HTMLCanvasElement;
  readonly #context: CanvasRenderingContext2D | null;
  readonly #specks: ReadonlyArray<DustSpeck> = spreadDust(SPECK_COUNT);
  #place: DustPlace;
  /** The moves that are not finished yet. */
  #glides: ReadonlyArray<Glide> = [];
  #gathered: number;
  #wantedGathered: number;
  #clock = 0;
  #lastFrame = 0;
  #frame = 0;
  #isStill = false;

  constructor(canvas: HTMLCanvasElement, place: DustPlace, gathered: number) {
    this.#canvas = canvas;
    this.#context = canvas.getContext("2d");
    this.#place = place;
    this.#gathered = gathered;
    this.#wantedGathered = gathered;
  }

  /** Lets the ball turn, or keeps it still for people who want less movement. */
  setStill(isStill: boolean): void {
    this.#isStill = isStill;
    this.stop();
    if (isStill) this.#arrive();
    else this.#frame = window.requestAnimationFrame(this.#tick);
  }

  stop(): void {
    window.cancelAnimationFrame(this.#frame);
    this.#lastFrame = 0;
  }

  moveTo(place: DustPlace, gathered: number): void {
    if (place !== this.#place) {
      this.#glides = [...this.#glides, { from: this.#place, to: place, left: 1 }];
      this.#place = place;
    }
    this.#wantedGathered = gathered;
    if (this.#isStill) this.#arrive();
  }

  /** Matches the drawing to the size of the window. */
  fit(): void {
    const scale = Math.min(window.devicePixelRatio, 2);
    this.#canvas.width = Math.round(this.#canvas.clientWidth * scale);
    this.#canvas.height = Math.round(this.#canvas.clientHeight * scale);
    this.#context?.setTransform(scale, 0, 0, scale, 0, 0);
    this.#draw();
  }

  /** Where the ball is now. It is worked out from the places, so it also holds in a resized window. */
  #findSpot(): DustSpot {
    const spot = this.#measure(this.#place);
    for (const { from, to, left } of this.#glides) {
      const [start, end] = [this.#measure(from), this.#measure(to)];
      spot.x += (start.x - end.x) * left;
      spot.y += (start.y - end.y) * left;
      spot.reach += (start.reach - end.reach) * left;
    }
    return spot;
  }

  #measure({ x, y, from, radius }: DustPlace): DustSpot {
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const unit = clamp(Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT), 0.72, 1.25);
    const reach = radius * unit;
    if (from === "top") return { x: x * width, y: y * unit, reach };
    const nearest = WORDS_END * unit + reach;
    return { x: Math.max(nearest, x * width), y: height / 2 + y * unit, reach };
  }

  #arrive(): void {
    this.#glides = [];
    this.#gathered = this.#wantedGathered;
    this.#draw();
  }

  readonly #tick = (now: number): void => {
    const step = this.#lastFrame === 0 ? 0 : Math.min(50, now - this.#lastFrame);
    this.#lastFrame = now;
    this.#clock += step;
    const remaining = Math.exp(-step / MOVE_MS);
    this.#glides = this.#glides
      .map((glide) => ({ ...glide, left: glide.left * remaining }))
      .filter(({ left }) => left > ARRIVED_AT);
    const most = step * GATHER_PER_MS;
    this.#gathered += clamp(this.#wantedGathered - this.#gathered, -most, most);
    this.#draw();
    this.#frame = window.requestAnimationFrame(this.#tick);
  };

  #draw(): void {
    const context = this.#context;
    if (context === null) return;
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const { x: middleX, y: middleY, reach } = this.#findSpot();
    const angle = this.#clock * SPIN_PER_MS;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#fff";
    for (const speck of this.#specks) {
      const joined = smooth(clamp((this.#gathered * (1 + JOINING) - speck.turn) / JOINING, 0, 1));
      if (joined === 0 && !speck.isSeenLoose) continue;
      const x = speck.x * cos - speck.z * sin;
      const z = speck.x * sin + speck.z * cos;
      if (joined === 1 && z < HIDDEN_BEHIND) continue;
      const light = Math.max(0, x * -0.45 + speck.y * -0.55 + z * 0.7);
      const ballAlpha = z < HIDDEN_BEHIND ? 0 : 0.1 + 0.9 * light;
      const looseAlpha = speck.isSeenLoose ? 0.16 + 0.3 * speck.turn : 0;
      const looseX = this.#sway(speck) * width;
      const alpha = looseAlpha + (ballAlpha - looseAlpha) * joined;
      if (alpha < 0.02) continue;
      const size = speck.looseSize + (reach * (0.0024 + light * 0.0078) - speck.looseSize) * joined;
      context.globalAlpha = alpha;
      context.beginPath();
      context.arc(
        looseX + (middleX + x * reach - looseX) * joined,
        speck.looseY * height + (middleY + speck.y * reach - speck.looseY * height) * joined,
        size,
        0,
        FULL_CIRCLE,
      );
      context.fill();
    }
  }

  /** Bigger specks are nearer, so they float faster. */
  #sway({ looseX, looseSize, turn }: DustSpeck): number {
    return looseX + Math.sin(this.#clock * looseSize * 0.000_13 + turn * FULL_CIRCLE) * SWAY;
  }
}
