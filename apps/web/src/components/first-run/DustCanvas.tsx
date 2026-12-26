import { useEffect, useRef } from "react";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const FULL_TURN = Math.PI * 2;

interface DustGrain {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly strength: number;
  readonly speedX: number;
  readonly speedY: number;
  readonly phase: number;
  readonly isWarm: boolean;
}

/** Scatters the grains the same way each time, so that they stay put from one step to the next. */
function scatterDust(count: number): ReadonlyArray<DustGrain> {
  let seed = 9301;
  const next = () => {
    seed = (seed * 9301 + 49_297) % 233_280;
    return seed / 233_280;
  };
  return Array.from({ length: count }, () => {
    const nearness = next();
    const [x, y, brightness, turn] = [next(), next(), next(), next()];
    return {
      x,
      y,
      radius: 0.5 + nearness * nearness * 2.6,
      strength: 0.15 + brightness * 0.5,
      speedX: 3 + nearness * 9,
      speedY: -2 - nearness * 5,
      phase: turn * FULL_TURN,
      isWarm: turn > 0.86,
    };
  });
}

function wrap(value: number, size: number): number {
  return ((value % size) + size) % size;
}

function drawDust(canvas: HTMLCanvasElement, grains: ReadonlyArray<DustGrain>, seconds: number) {
  const context = canvas.getContext("2d");
  if (context === null) return;
  const { clientWidth: width, clientHeight: height } = canvas;
  const { onSky = "", onSkyGlow = "" } = canvas.dataset;
  context.clearRect(0, 0, width, height);
  for (const { phase, ...grain } of grains) {
    const driftX = grain.speedX * seconds + Math.sin(seconds * 0.4 + phase) * 12;
    const driftY = grain.speedY * seconds + Math.cos(seconds * 0.3 + phase) * 9;
    context.globalAlpha = grain.strength * (0.7 + 0.3 * Math.sin(seconds * 0.8 + phase));
    context.fillStyle = grain.isWarm ? onSkyGlow : onSky;
    context.beginPath();
    const x = wrap(grain.x * width + driftX, width);
    const y = wrap(grain.y * height + driftY, height);
    context.arc(x, y, grain.radius, 0, FULL_TURN);
    context.fill();
  }
}

/** Matches the canvas to its place on the screen, and reads the colours the sky has for it. */
function fitCanvas(canvas: HTMLCanvasElement): void {
  const scale = window.devicePixelRatio;
  canvas.width = Math.round(canvas.clientWidth * scale);
  canvas.height = Math.round(canvas.clientHeight * scale);
  canvas.getContext("2d")?.scale(scale, scale);
  const style = window.getComputedStyle(canvas);
  canvas.dataset["onSky"] = style.getPropertyValue("--on-sky");
  canvas.dataset["onSkyGlow"] = style.getPropertyValue("--on-sky-glow");
}

/** Dust that drifts slowly through the sky, and hangs still for people who want less movement. */
export function DustCanvas({ count }: { readonly count: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const grains = scatterDust(count);
    const motion = window.matchMedia(REDUCED_MOTION);
    let isStill = motion.matches;
    let frame = 0;
    const draw = (atMs: number) => {
      drawDust(canvas, grains, isStill ? 0 : atMs / 1000);
      if (!isStill) frame = window.requestAnimationFrame(draw);
    };
    const redraw = () => {
      window.cancelAnimationFrame(frame);
      fitCanvas(canvas);
      draw(performance.now());
    };
    const handleMotionChange = (event: MediaQueryListEvent) => {
      isStill = event.matches;
      redraw();
    };
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    motion.addEventListener("change", handleMotionChange);
    return () => {
      motion.removeEventListener("change", handleMotionChange);
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [count]);
  return <canvas ref={canvasRef} className="first-run-dust" aria-hidden="true" />;
}
