// @effect-diagnostics globalRandom:off
import { drawing, isStill } from "./page.ts";

interface Flight {
  readonly x: number;
  readonly y: number;
  readonly toX: number;
  readonly toY: number;
  readonly wait: number;
  readonly lift: number;
}

interface Speck extends Flight {
  readonly start: number;
  readonly time: number;
  readonly scrolled: number;
  readonly color: string;
  readonly size: number;
  readonly light: number;
}

const canvas = drawing("#flight");
const context = canvas.getContext("2d");
let specks: ReadonlyArray<Speck> = [];
let isFlying = false;

function drawSpeck(paint: CanvasRenderingContext2D, speck: Speck, now: number): void {
  const done = Math.max(0, (now - speck.start) / speck.time);
  const eased = done * done * (3 - 2 * done);
  const scrolledSince = scrollY - speck.scrolled;
  const x = speck.x + (speck.toX - speck.x) * eased;
  const rise = Math.sin(done * Math.PI) * speck.lift;
  const y = speck.y - scrolledSince + (speck.toY - speck.y) * eased - rise;
  paint.globalAlpha = Math.min(1, (1 - done) * 5) * speck.light;
  paint.fillStyle = speck.color;
  paint.beginPath();
  paint.arc(x, y, speck.size, 0, Math.PI * 2);
  paint.fill();
}

/** Matches the drawing to the window, which can change while specks are in the air. */
function fitCanvas(paint: CanvasRenderingContext2D): void {
  const scale = Math.min(devicePixelRatio, 2);
  const [width, height] = [Math.round(innerWidth * scale), Math.round(innerHeight * scale)];
  if (canvas.width !== width || canvas.height !== height || paint.getTransform().a !== scale) {
    canvas.width = width;
    canvas.height = height;
    paint.setTransform(scale, 0, 0, scale, 0, 0);
  }
}

function drawFlight(now: number): void {
  if (context === null) {
    return;
  }
  fitCanvas(context);
  context.clearRect(0, 0, innerWidth, innerHeight);
  specks = specks.filter((speck) => now < speck.start + speck.time);
  for (const speck of specks) {
    drawSpeck(context, speck, now);
  }
  isFlying = specks.length > 0;
  if (isFlying) {
    requestAnimationFrame(drawFlight);
  }
}

function release(count: number, color: string, plan: () => Flight): void {
  if (isStill()) {
    return;
  }
  const now = performance.now();
  const added = Array.from({ length: count }, () => {
    const flight = plan();
    return {
      ...flight,
      start: now + flight.wait,
      time: 700 + Math.random() * 500,
      scrolled: scrollY,
      color,
      size: 0.8 + Math.random() * 2.1,
      light: 0.4 + Math.random() * 0.6,
    };
  });
  specks = [...specks, ...added];
  if (isFlying) {
    return;
  }
  isFlying = true;
  requestAnimationFrame(drawFlight);
}

/** Turns a row into specks that land on the ball of dust. */
export function turnToDust(row: HTMLElement, ball: HTMLElement): void {
  const from = row.getBoundingClientRect();
  const to = ball.getBoundingClientRect();
  release(260, "#fff", () => {
    const along = Math.random();
    const angle = Math.random() * Math.PI * 2;
    const spread = Math.sqrt(Math.random()) * to.width * 0.36;
    return {
      x: from.left + along * from.width,
      y: from.top + (0.15 + Math.random() * 0.7) * from.height,
      toX: to.left + to.width / 2 + Math.cos(angle) * spread,
      toY: to.top + to.height / 2 + Math.sin(angle) * spread,
      wait: along * 260,
      lift: 10 + Math.random() * 60,
    };
  });
}

/** Lets a part of the page fall apart in every direction. */
export function blowAway(part: HTMLElement, color = "#fff"): void {
  const box = part.getBoundingClientRect();
  release(420, color, () => {
    const x = box.left + Math.random() * box.width;
    const y = box.top + Math.random() * box.height;
    const angle = Math.random() * Math.PI * 2;
    const far = 40 + Math.random() * 190;
    return {
      x,
      y,
      toX: x + Math.cos(angle) * far,
      toY: y + Math.sin(angle) * far,
      wait: Math.random() * 90,
      lift: 20,
    };
  });
}
