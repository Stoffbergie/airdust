// @effect-diagnostics globalFetch:off nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import * as Electron from "electron";

import type { DaemonEndpoint } from "./daemonProcess.ts";
import { isWhatsAppPageLinked, linkWhatsAppPage, runWhatsAppPageTask } from "./whatsappPage.ts";
import type { PageAnswer, PageTask } from "./whatsappPageTasks.ts";

const TRY_AGAIN_MS = 3000;

interface PageJob {
  readonly id: string;
  readonly task: PageTask;
}

interface PageReport {
  readonly jobId: string;
  readonly answer: PageAnswer;
}

/** Tells the daemon how the last thing went, and waits until it has something else to do. */
async function askForJob(
  daemon: DaemonEndpoint,
  report: PageReport | undefined,
): Promise<PageJob | undefined> {
  const response = await fetch(`http://127.0.0.1:${String(daemon.port)}/api/whatsapp-page`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-airdust-confirm-token": daemon.confirmToken,
    },
    body: JSON.stringify(report ?? {}),
  });
  if (!response.ok) throw new Error(`The daemon answered ${String(response.status)}`);
  const { job } = (await response.json()) as { readonly job?: PageJob };
  return job;
}

let isWorking = false;

/** Does what the daemon asks for on the page, for as long as that is linked. */
async function work(reachDaemon: () => Promise<DaemonEndpoint | null>): Promise<void> {
  if (isWorking) return;
  isWorking = true;
  let report: PageReport | undefined;
  while (isWhatsAppPageLinked() || report !== undefined) {
    try {
      const daemon = await reachDaemon();
      if (daemon === null) throw new Error("The daemon is not there");
      const job = await askForJob(daemon, report);
      report = job && { jobId: job.id, answer: await runWhatsAppPageTask(job.task) };
    } catch {
      report = undefined;
      await NodeTimersPromises.setTimeout(TRY_AGAIN_MS);
    }
  }
  isWorking = false;
}

/** Starts working for the daemon when the page is linked, and lets the main window link it. */
export function registerWhatsAppPage(reachDaemon: () => Promise<DaemonEndpoint | null>): void {
  void work(reachDaemon);
  Electron.ipcMain.handle("airdust:is-whatsapp-linked", () => isWhatsAppPageLinked());
  Electron.ipcMain.handle("airdust:link-whatsapp", async () => {
    const isLinked = await linkWhatsAppPage();
    if (isLinked) void work(reachDaemon);
    return isLinked;
  });
}
