// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { DESKTOP_PID_FILE } from "@airdust/shared/desktopPid";

import type { DaemonEndpoint } from "./daemonProcess.ts";

const REQUEST_TIMEOUT_MS = 2000;

async function tellAsleep({ port, uiToken }: DaemonEndpoint): Promise<void> {
  await fetch(`http://127.0.0.1:${String(port)}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-airdust-ui-token": uiToken },
    body: JSON.stringify({ method: "ownPresence.leave", params: {} }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

let current: DaemonEndpoint | undefined;

/**
 * Lets this daemon know that the app is open, and when this Mac goes to sleep, so that others do
 * not see the owner as online after that.
 */
export function shareOwnerSigns(daemon: DaemonEndpoint): void {
  const isFirst = current === undefined;
  current = daemon;
  const pidPath = NodePath.join(daemon.dataDir, DESKTOP_PID_FILE);
  NodeFS.writeFileSync(pidPath, String(process.pid), { mode: 0o600 });
  if (!isFirst) return;
  Electron.app.on("will-quit", () => NodeFS.rmSync(pidPath, { force: true }));
  void Electron.app.whenReady().then(() => {
    Electron.powerMonitor.on("suspend", () => {
      if (current !== undefined) void tellAsleep(current).catch(() => undefined);
    });
  });
}
