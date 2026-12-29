import { useEffect, useRef } from "react";

import { DustBall, type DustPlace } from "../../lib/dustBall.ts";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

interface FirstRunDustProps {
  readonly place: DustPlace;
  /** How much of the dust is on the ball, from 0 to 1. */
  readonly gathered: number;
  /** Whether all the dust is still loose when the window opens. */
  readonly startsLoose: boolean;
}

/** The dust behind the welcome. It gathers into one ball while the setup goes on. */
export function FirstRunDust({ place, gathered, startsLoose }: FirstRunDustProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ballRef = useRef<DustBall | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    ballRef.current ??= new DustBall(canvas, place, startsLoose ? 0 : gathered);
    ballRef.current.moveTo(place, gathered);
  }, [place, gathered, startsLoose]);

  useEffect(() => {
    const [canvas, ball] = [canvasRef.current, ballRef.current];
    if (canvas === null || ball === null) return;
    const motion = window.matchMedia(REDUCED_MOTION);
    const handleMotionChange = () => ball.setStill(motion.matches);
    const observer = new ResizeObserver(() => ball.fit());
    observer.observe(canvas);
    motion.addEventListener("change", handleMotionChange);
    handleMotionChange();
    return () => {
      motion.removeEventListener("change", handleMotionChange);
      observer.disconnect();
      ball.stop();
    };
  }, []);

  return <canvas ref={canvasRef} className="first-run-dust" aria-hidden="true" />;
}
