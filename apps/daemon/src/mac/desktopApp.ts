// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { DESKTOP_PID_FILE } from "@airdust/shared/app/desktopPid";

/** Whether the app itself runs. This service goes on without it, to notice new messages. */
export function isDesktopAppOpen(dataDir: string): boolean {
  if (process.platform !== "darwin") return true;
  try {
    const pid = Number(NodeFS.readFileSync(NodePath.join(dataDir, DESKTOP_PID_FILE), "utf8"));
    return pid > 0 && process.kill(pid, 0);
  } catch {
    return false;
  }
}
