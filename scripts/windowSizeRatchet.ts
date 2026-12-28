// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  describeSlowdowns,
  lowerSpeedLimits,
  readSpeedLimits,
  type SpeedMeasurements,
} from "./speed/speedLimits.ts";

const WINDOW_DIR = NodePath.resolve(import.meta.dirname, "../apps/web/dist");

/** Adds up the scripts and styles the built page asks for before it can show anything. */
function measureWindowSize(): SpeedMeasurements {
  const page = NodeFS.readFileSync(NodePath.join(WINDOW_DIR, "index.html"), "utf8");
  const files = [...page.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(js|css))"/g)];
  if (files.length === 0) throw new Error("The built page names no scripts or styles");
  const sumBytes = (type: string) =>
    files
      .filter(([, , extension]) => extension === type)
      .map(([, file = ""]) => NodeFS.statSync(NodePath.join(WINDOW_DIR, file)).size)
      .reduce((sum, size) => sum + size, 0);
  return {
    "starting the window: bytes of script": { value: sumBytes("js") },
    "starting the window: bytes of styles": { value: sumBytes("css") },
  };
}

const measured = measureWindowSize();
if (process.argv.includes("--check")) {
  const slowdowns = describeSlowdowns(measured, readSpeedLimits());
  if (slowdowns.length > 0) {
    console.error("The window loads more than scripts/speed/limits.json allows:");
    console.error(slowdowns.join("\n"));
    process.exit(1);
  }
} else {
  for (const line of lowerSpeedLimits(measured)) console.log(line);
}
