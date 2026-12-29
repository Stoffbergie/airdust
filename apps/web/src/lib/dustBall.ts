import { type DustSpeck, spreadDust } from "./dustSpecks.ts";

const FULL_CIRCLE = Math.PI * 2;
const SPECK_COUNT = 3600;
const SPIN_PER_MS = 0.000_07;
const MOVE_MS = 520;
const GATHER_PER_MS = 0.000_45;
const JOINING = 0.22;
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
  readonly x: number;
  readonly y: number;
  readonly reach: number;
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
  #spot: DustSpot;
  #gathered = 0;
  #wantedGathered = 0;
  #clock = 0;
  #lastFrame = 0;
  #frame = 0;
  #isStill = false;

  constructor(canvas: HTMLCanvasElement, place: DustPlace) {
    this.#canvas = canvas;
    this.#context = canvas.getContext("2d");
    this.#place = place;
    this.#spot = this.#findSpot();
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
    this.#place = place;
    this.#wantedGathered = gathered;
    if (this.#isStill) this.#arrive();
  }

  /** Matches the drawing to the size of the window. */
  fit(): void {
    const scale = Math.min(window.devicePixelRatio, 2);
    this.#canvas.width = Math.round(this.#canvas.clientWidth * scale);
    this.#canvas.height = Math.round(this.#canvas.clientHeight * scale);
    this.#context?.setTransform(scale, 0, 0, scale, 0, 0);
    this.#spot = this.#findSpot();
    this.#draw();
  }

  #findSpot(): DustSpot {
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const { x, y, from, radius } = this.#place;
    const unit = clamp(Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT), 0.72, 1.25);
    const reach = radius * unit;
    if (from === "top") return { x: x * width, y: y * unit, reach };
    const nearest = WORDS_END * unit + reach;
    return { x: Math.max(nearest, x * width), y: height / 2 + y * unit, reach };
  }

  #arrive(): void {
    this.#spot = this.#findSpot();
    this.#gathered = this.#wantedGathered;
    this.#draw();
  }

  readonly #tick = (now: number): void => {
    const step = this.#lastFrame === 0 ? 0 : Math.min(50, now - this.#lastFrame);
    this.#lastFrame = now;
    this.#clock += step;
    const nearer = 1 - Math.exp(-step / MOVE_MS);
    const { x, y, reach } = this.#spot;
    const wanted = this.#findSpot();
    this.#spot = {
      x: x + (wanted.x - x) * nearer,
      y: y + (wanted.y - y) * nearer,
      reach: reach + (wanted.reach - reach) * nearer,
    };
    const most = step * GATHER_PER_MS;
    this.#gathered += clamp(this.#wantedGathered - this.#gathered, -most, most);
    this.#draw();
    this.#frame = window.requestAnimationFrame(this.#tick);
  };

  #draw(): void {
    const context = this.#context;
    if (context === null) return;
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const { x: middleX, y: middleY, reach } = this.#spot;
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
      const looseX = this.#drift(speck.looseX, speck.looseSize) * width;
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

  /** Bigger specks are nearer, so they float past faster. */
  #drift(from: number, size: number): number {
    const at = from + this.#clock * size * 0.000_004;
    return at - Math.floor(at);
  }
}
