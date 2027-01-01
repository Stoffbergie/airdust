// @effect-diagnostics globalFetch:off
import * as Electron from "electron";

import type { DaemonEndpoint } from "../daemonProcess.ts";
import { canReplaceApp, restartInto } from "./updateRestart.ts";
import { checkForUpdate, currentUpdate, followUpdates } from "./updateSchedule.ts";

const REQUEST_TIMEOUT_MS = 5000;
const RELEASES_URL = "https://github.com/Stoffbergie/airdust/releases/tag";

/** Without an answer something may be on its way, so then it counts as unsent. */
async function hasUnsent(daemon: DaemonEndpoint | null): Promise<boolean> {
  if (daemon === null) return true;
  const response = await fetch(`http://127.0.0.1:${String(daemon.port)}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-airdust-ui-token": daemon.uiToken },
    body: JSON.stringify({ method: "outbox.hasUnsent", params: {} }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const answer = (await response.json()) as {
    readonly result?: { readonly hasUnsent?: unknown };
  };
  return answer.result?.hasUnsent !== 0;
}

async function describeCheck() {
  const currentVersion = Electron.app.getVersion();
  try {
    const update = await checkForUpdate();
    if (update === undefined) return { status: "up_to_date" as const, currentVersion };
    return {
      status: "update_available" as const,
      currentVersion,
      latestVersion: update.version,
      releaseUrl: `${RELEASES_URL}/v${update.version}`,
      isByHand: !canReplaceApp(),
    };
  } catch {
    return { status: "error" as const, currentVersion };
  }
}

/** Looks for newer versions, and lets the window do so and restart into one. */
export function registerUpdateIpc(getDaemon: () => DaemonEndpoint | null): void {
  void Electron.app.whenReady().then(followUpdates);
  Electron.ipcMain.handle("airdust:check-updates", describeCheck);
  Electron.ipcMain.handle("airdust:get-update", currentUpdate);
  Electron.ipcMain.handle("airdust:restart-to-update", async () => {
    const update = currentUpdate();
    if (update?.isReady !== true) return "failed";
    try {
      if (await hasUnsent(getDaemon())) return "unsent";
      await restartInto(update.version);
      return "restarting";
    } catch (error) {
      process.stderr.write(`the update was not put in place: ${String(error)}\n`);
      return "failed";
    }
  });
}
