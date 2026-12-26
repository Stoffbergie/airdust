import type { CSSProperties } from "react";

import { DustCanvas } from "./DustCanvas.tsx";

interface FirstRunSkyProps {
  /** How far the day has come, from 0 for the night to 1, or nothing before it starts. */
  readonly lift: number | undefined;
}

/** The night sky behind the welcome. It turns towards the morning with every step. */
export function FirstRunSky({ lift }: FirstRunSkyProps) {
  const hasStarted = lift !== undefined;
  return (
    <div className="absolute inset-0" aria-hidden="true">
      <img
        src="/sky/dusk.avif"
        alt=""
        className="first-run-photo"
        style={{ "--lift": lift ?? 0 } as CSSProperties}
      />
      <div className="first-run-shade" />
      <img
        src="/sky/night.avif"
        alt=""
        className={`first-run-photo is-whole ${hasStarted ? "opacity-0" : ""}`}
      />
      <DustCanvas count={90} />
    </div>
  );
}
