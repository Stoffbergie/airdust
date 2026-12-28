// @effect-diagnostics globalConsole:off
import { lowerSpeedLimits, measureSpeed } from "./speed/speedLimits.ts";

const report = lowerSpeedLimits(await measureSpeed());
console.log(report.length === 0 ? "The speed limits are already tight." : report.join("\n"));
