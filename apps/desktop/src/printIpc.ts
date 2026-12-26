// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import * as Electron from "electron";

import { downloadAttachment, writeExclusiveTempFile } from "./attachmentDownload.ts";
import type { DaemonEndpoint } from "./daemonProcess.ts";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const LOAD_WITHIN_MS = 10_000;
const SUBMIT_WITHIN_MS = 30_000;
const MOST_COPIES = 99;
const LONGEST_JOB_NAME = 80;
const activePrints = new Set<Promise<unknown>>();

function isTimedOut(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { killed?: unknown }).killed === true
  );
}

/** Reports whether any print job is currently in flight. */
export function hasActivePrints(): boolean {
  return activePrints.size > 0;
}

/** Waits for print jobs already in flight before the desktop process quits. */
export async function waitForActivePrints(): Promise<void> {
  while (activePrints.size > 0) {
    await Promise.allSettled(activePrints);
  }
}

async function removeTempFiles(paths: ReadonlyArray<string>): Promise<void> {
  await Promise.all(
    paths.map((filePath) =>
      NodeFS.promises
        .rm(NodePath.dirname(filePath), { recursive: true, force: true })
        .catch(() => undefined),
    ),
  );
}

interface AttachmentRef {
  readonly itemId: string;
  readonly partId: string;
}

interface PrintJob {
  readonly html: string;
  readonly name: string;
  readonly printerId: string;
  readonly copies: number;
  readonly isTwoSided: boolean;
  readonly isColour: boolean;
  readonly attachments: ReadonlyArray<AttachmentRef>;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isCopies(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MOST_COPIES;
}

function isAttachmentRef(raw: unknown): raw is AttachmentRef {
  if (typeof raw !== "object" || raw === null) return false;
  const { itemId, partId } = raw as Partial<Record<keyof AttachmentRef, unknown>>;
  return isText(itemId) && isText(partId);
}

function isPrintJob(raw: unknown): raw is PrintJob {
  if (typeof raw !== "object" || raw === null) return false;
  const job = raw as Partial<Record<keyof PrintJob, unknown>>;
  const isWhole = isText(job.html) && typeof job.name === "string" && isText(job.printerId);
  const hasChoices = typeof job.isTwoSided === "boolean" && typeof job.isColour === "boolean";
  if (!isWhole || !hasChoices || !isCopies(job.copies)) return false;
  return Array.isArray(job.attachments) && job.attachments.every(isAttachmentRef);
}

async function findDefaultPrinter(): Promise<string | undefined> {
  try {
    const { stdout } = await run("lpstat", ["-d"]);
    return stdout.split(":").at(-1)?.trim();
  } catch {
    return undefined;
  }
}

async function listPrinters(
  window: Electron.BrowserWindow,
): Promise<ReadonlyArray<{ readonly id: string; readonly name: string }>> {
  const [printers, defaultId] = await Promise.all([
    window.webContents.getPrintersAsync(),
    findDefaultPrinter(),
  ]);
  const named = printers.map(({ name, displayName }) => ({ id: name, name: displayName || name }));
  return [
    ...named.filter((printer) => printer.id === defaultId),
    ...named.filter((printer) => printer.id !== defaultId),
  ];
}

/** Lays a page out in a window nobody sees, which runs no scripts and goes nowhere else. */
async function renderPdf(html: string): Promise<Buffer> {
  const page = new Electron.BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      partition: "airdust-print",
    },
  });
  page.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  page.webContents.on("will-navigate", (event) => event.preventDefault());
  let giveUp: NodeJS.Timeout | undefined;
  let htmlPath: string | undefined;
  let timedOut = false;
  try {
    htmlPath = writeExclusiveTempFile("mail.html", Buffer.from(html));
    const loading = page.loadFile(htmlPath);
    void loading.catch(() => undefined);
    const outOfTime = new Promise<void>((resolve) => {
      giveUp = setTimeout(() => {
        timedOut = true;
        resolve();
      }, LOAD_WITHIN_MS);
    });
    await Promise.race([loading, outOfTime]);
    if (timedOut) page.webContents.stop();
    return await page.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
  } finally {
    clearTimeout(giveUp);
    page.destroy();
    if (htmlPath !== undefined) await removeTempFiles([htmlPath]);
  }
}

/** Sends all of it as one job, so that a printer takes the whole of it or nothing. */
async function sendToPrinter(
  paths: ReadonlyArray<string>,
  job: PrintJob,
): Promise<"sent" | "uncertain"> {
  const sides = job.isTwoSided ? "two-sided-long-edge" : "one-sided";
  const ink = job.isColour
    ? ["-o", "print-color-mode=color", "-o", "ColorModel=RGB"]
    : ["-o", "print-color-mode=monochrome", "-o", "ColorModel=Gray"];
  const title = (job.name.trim() || "Email").slice(0, LONGEST_JOB_NAME);
  const sent = run(
    "lp",
    [
      "-d",
      job.printerId,
      "-n",
      String(job.copies),
      "-t",
      title,
      "-o",
      `sides=${sides}`,
      "-o",
      "fit-to-page",
      ...ink,
      ...paths,
    ],
    { timeout: SUBMIT_WITHIN_MS },
  );
  return sent.then(
    () => "sent" as const,
    (error: unknown) => {
      if (isTimedOut(error)) return "uncertain" as const;
      throw new Error("That printer did not take it");
    },
  );
}

async function print(job: PrintJob, daemon: DaemonEndpoint | null): Promise<"sent" | "uncertain"> {
  const paths: Array<string> = [];
  const abort = new AbortController();
  try {
    paths.push(writeExclusiveTempFile("mail.pdf", await renderPdf(job.html)));
    for (const { itemId, partId } of job.attachments) {
      const file =
        daemon &&
        (await downloadAttachment(
          daemon,
          { itemId, partId },
          { signal: abort.signal, onProgress: () => undefined },
        ));
      if (!file) throw new Error("An attachment is not downloaded yet");
      paths.push(file.filePath);
    }
    return await sendToPrinter(paths, job);
  } finally {
    await removeTempFiles(paths);
  }
}

/** Registers the handlers that list the printers of this Mac and print on one of them. */
export function registerPrintIpcHandlers(args: {
  readonly getDaemon: () => DaemonEndpoint | null;
  readonly getWindow: () => Electron.BrowserWindow | null;
}): void {
  Electron.ipcMain.handle("airdust:list-printers", async () => {
    const window = args.getWindow();
    return window === null ? [] : listPrinters(window);
  });
  Electron.ipcMain.handle("airdust:print", async (_event, raw: unknown) => {
    if (!isPrintJob(raw)) return { ok: false, error: "This cannot be printed" };
    const job = print(raw, args.getDaemon());
    activePrints.add(job);
    try {
      const outcome = await job;
      if (outcome === "uncertain") {
        return {
          ok: false,
          isUncertain: true,
          error:
            "The printer took too long to answer. Check your printer queue before trying again.",
        };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not print" };
    } finally {
      activePrints.delete(job);
    }
  });
}
