import { describe, expect, it } from "vite-plus/test";

import { fitBounds } from "./windowBounds.ts";

describe("fitBounds", () => {
  const minimumSize = { width: 960, height: 620 };
  const primaryWorkArea = { x: 0, y: 25, width: 1728, height: 1092 };

  it("keeps bounds unchanged when they already fit inside the work area", () => {
    const saved = { x: 120, y: 80, width: 1320, height: 880 };
    expect(fitBounds(saved, primaryWorkArea, minimumSize)).toEqual(saved);
  });

  it("clamps oversized and partially off-screen bounds inside the work area", () => {
    const oversized = { x: 1200, y: 500, width: 2400, height: 1400 };
    expect(fitBounds(oversized, primaryWorkArea, minimumSize)).toEqual({
      x: 0,
      y: 25,
      width: 1728,
      height: 1092,
    });
  });

  it("centers bounds when the previous external display is disconnected", () => {
    const externalDisplayBounds = { x: 2560, y: 100, width: 1200, height: 800 };
    expect(fitBounds(externalDisplayBounds, primaryWorkArea, minimumSize)).toEqual({
      x: 264,
      y: 171,
      width: 1200,
      height: 800,
    });
  });
});
