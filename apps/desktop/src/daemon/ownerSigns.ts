// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { DESKTOP_PID_FILE } from "@airdust/shared/app/desktopPid";

import type { DaemonEndpoint } from "./daemonProcess.ts";

const REQUEST_TIMEOUT_MS = 2000;

let current: DaemonEndpoint | undefined;
let isMarked = false;

async function tellAsleep(): Promise<void> {
  if (current === undefined) return;
  const { port, uiToken } = current;
  await fetch(`http://127.0.0.1:${String(port)}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-airdust-ui-token": uiToken },
    body: JSON.stringify({ method: "ownPresence.leave", params: {} }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

/** The power monitor only works once the app is ready. */
async function followSleep(): Promise<void> {
  await Electron.app.whenReady();
  Electron.powerMonitor.on("suspend", () => void tellAsleep().catch(() => undefined));
}

/** Leaves a mark that the app is open, and takes away only its own mark when the app quits. */
function markOpen(pidPath: string): void {
  try {
    NodeFS.writeFileSync(pidPath, String(process.pid), { mode: 0o600 });
  } catch (err) {
    process.stderr.write(`others will see the owner as offline: ${String(err)}\n`);
    return;
  }
  if (isMarked) return;
  isMarked = true;
  Electron.app.on("will-quit", () => NodeFS.rmSync(pidPath, { force: true }));
}

/**
 * Lets this daemon know that the app is open, and when this Mac goes to sleep, so that others do
 * not see the owner as online after that.
 */
export function shareOwnerSigns(daemon: DaemonEndpoint): void {
  const isFirst = current === undefined;
  current = daemon;
  markOpen(NodePath.join(daemon.dataDir, DESKTOP_PID_FILE));
  if (isFirst) void followSleep();
}
