// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

/** Path of the signed Swift helper that talks to EventKit. */
export function resolveCalendarHelperPath(): string {
  const envPath = process.env["AIRDUST_CALENDAR_HELPER"];
  if (envPath !== undefined && envPath.length > 0) return envPath;
  const moduleDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  return NodePath.resolve(
    moduleDir,
    "../../../../helpers/calendar/.build/release/airdust-calendar-helper",
  );
}
