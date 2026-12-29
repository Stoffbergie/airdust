// @effect-diagnostics globalFetch:off nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import * as Electron from "electron";

import type { PageJob, PageReport } from "@airdust/shared/whatsappPage";

import type { DaemonEndpoint } from "./daemonProcess.ts";
import { findPageUse, isWhatsAppPageLinked, runWhatsAppPageTask, usePage } from "./whatsappPage.ts";
import { linkWhatsAppPage, stopLinkingWhatsAppPage } from "./whatsappPageLink.ts";

const TRY_AGAIN_MS = 3000;
const REPORT_WITHIN_MS = 10_000;
const QUIT_WITHIN_MS = 1000;

/** Tells the daemon how a job went, or waits until there is one when there is nothing to tell. */
async function callDaemon(
  daemon: DaemonEndpoint,
  report?: PageReport,
): Promise<PageJob | undefined> {
  const response = await fetch(`http://127.0.0.1:${String(daemon.port)}/api/whatsapp-page`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-airdust-confirm-token": daemon.confirmToken,
    },
    body: JSON.stringify(report ?? {}),
    signal: report === undefined ? null : AbortSignal.timeout(REPORT_WITHIN_MS),
  });
  if (!response.ok) throw new Error(`The daemon answered ${String(response.status)}`);
  const { job } = (await response.json()) as { readonly job?: PageJob };
  return job;
}

/** Takes nothing new for a moment when the app may be about to quit, which would lose it. */
async function waitForQuit(): Promise<void> {
  const isInSight = Electron.BrowserWindow.getAllWindows().some((win) => win.isVisible());
  if (!isInSight) await NodeTimersPromises.setTimeout(QUIT_WITHIN_MS);
}

let isWorking = false;

/** Does what the daemon asks for on the page, for as long as that is linked. */
async function work(reachDaemon: () => Promise<DaemonEndpoint | null>): Promise<void> {
  if (isWorking) return;
  isWorking = true;
  while (isWhatsAppPageLinked()) {
    try {
      const daemon = await reachDaemon();
      if (daemon === null) throw new Error("The daemon is not there");
      const job = await callDaemon(daemon);
      if (job === undefined) continue;
      await usePage(async () => {
        await callDaemon(daemon, { jobId: job.id, answer: await runWhatsAppPageTask(job.task) });
      });
      await waitForQuit();
    } catch {
      await NodeTimersPromises.setTimeout(TRY_AGAIN_MS);
    }
  }
  isWorking = false;
}

/** Quits a moment later when something is on its way, so that nobody loses a message that way. */
function finishBeforeQuitting(event: Electron.Event): void {
  const use = findPageUse();
  if (use === undefined) return;
  event.preventDefault();
  for (const win of Electron.BrowserWindow.getAllWindows()) win.hide();
  void use.then(() => Electron.app.quit());
}

/** Starts working for the daemon when the page is linked, and lets the main window link it. */
export function registerWhatsAppPage(reachDaemon: () => Promise<DaemonEndpoint | null>): void {
  void work(reachDaemon);
  Electron.app.on("before-quit", finishBeforeQuitting);
  Electron.ipcMain.handle("airdust:stop-linking-whatsapp", stopLinkingWhatsAppPage);
  Electron.ipcMain.handle("airdust:is-whatsapp-linked", () => isWhatsAppPageLinked());
  Electron.ipcMain.handle("airdust:link-whatsapp", async ({ sender }) => {
    sender.once("destroyed", stopLinkingWhatsAppPage);
    const isLinked = await linkWhatsAppPage((picture) => {
      if (!sender.isDestroyed()) sender.send("airdust:whatsapp-code", picture);
    });
    if (!sender.isDestroyed()) sender.off("destroyed", stopLinkingWhatsAppPage);
    if (isLinked) void work(reachDaemon);
    return isLinked;
  });
}
