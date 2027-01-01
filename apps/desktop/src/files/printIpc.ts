// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import * as Electron from "electron";

import { KnownFailure, toFailureAnswer } from "@airdust/shared/app/knownFailure";

import type { DaemonEndpoint } from "../daemon/daemonProcess.ts";
import { downloadAttachment, writeTempFile } from "./attachmentDownload.ts";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const LOAD_WITHIN_MS = 10_000;
const DOWNLOAD_WITHIN_MS = 60_000;
const SUBMIT_WITHIN_MS = 30_000;
const DEFAULT_PRINTER_WITHIN_MS = 3000;
const MOST_COPIES = 99;
const LONGEST_JOB_NAME = 80;
const TOOK_TOO_LONG =
  "The printer took too long to answer. Check your printer queue before trying again.";

function isTimedOut(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { killed?: unknown }).killed === true
  );
}

/** Whether a command ran and said no, as opposed to one that never started. */
function hasAnswered(error: unknown): boolean {
  return error instanceof Error && "code" in error && typeof error.code === "number";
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

/** Reads which printer is the usual one. A preset saved for it comes after a slash. */
async function findDefaultPrinter(): Promise<string | undefined> {
  try {
    const { stdout } = await run("lpstat", ["-d"], { timeout: DEFAULT_PRINTER_WITHIN_MS });
    return /: *([^/\s]+)/.exec(stdout)?.[1];
  } catch {
    return undefined;
  }
}

async function listPrinters(
  window: Electron.BrowserWindow,
): Promise<ReadonlyArray<{ readonly id: string; readonly name: string }>> {
  const [printers, usual] = await Promise.all([
    window.webContents.getPrintersAsync(),
    findDefaultPrinter(),
  ]);
  return printers
    .map(({ name, displayName }) => ({ id: name, name: displayName || name }))
    .sort((a, b) => Number(b.id === usual) - Number(a.id === usual));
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
    htmlPath = writeTempFile("mail.html", Buffer.from(html));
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

function stripControlChars(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? " " : ch;
  }
  return out.trim();
}

/** Sends all of it as one job, so that a printer takes the whole of it or nothing. */
async function sendToPrinter(paths: ReadonlyArray<string>, job: PrintJob): Promise<void> {
  const sides = job.isTwoSided ? "two-sided-long-edge" : "one-sided";
  const ink = job.isColour
    ? ["-o", "print-color-mode=color", "-o", "ColorModel=RGB"]
    : ["-o", "print-color-mode=monochrome", "-o", "ColorModel=Gray"];
  const rawTitle = stripControlChars(job.name) || "Airdust";
  const title = Array.from(rawTitle).slice(0, LONGEST_JOB_NAME).join("");
  await run(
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
  ).catch((error: unknown) => {
    if (isTimedOut(error)) throw new KnownFailure(TOOK_TOO_LONG);
    if (hasAnswered(error)) throw new KnownFailure("That printer did not take it");
    throw error;
  });
}

async function downloadForPrint(
  daemon: DaemonEndpoint | null,
  file: AttachmentRef,
): Promise<string> {
  if (daemon === null) throw new KnownFailure("The attachments cannot be read right now");
  const signal = AbortSignal.timeout(DOWNLOAD_WITHIN_MS);
  const downloaded = await downloadAttachment(daemon, file, {
    signal,
    onProgress: () => undefined,
  }).catch((error: unknown) => {
    if (signal.aborted) throw new KnownFailure("An attachment takes too long to come. Try again");
    if (error instanceof KnownFailure) throw error;
    throw new Error("An attachment could not be read");
  });
  if (downloaded === undefined || downloaded === "refused") {
    throw new KnownFailure(
      "An attachment is not on this Mac. Open it in the app it came from, then try again",
    );
  }
  return downloaded.filePath;
}

async function print(job: PrintJob, getDaemon: () => DaemonEndpoint | null): Promise<void> {
  const paths: Array<string> = [];
  try {
    paths.push(writeTempFile("mail.pdf", await renderPdf(job.html)));
    for (const file of job.attachments) paths.push(await downloadForPrint(getDaemon(), file));
    await sendToPrinter(paths, job);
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
    try {
      await print(raw, args.getDaemon);
      return { ok: true };
    } catch (error) {
      return toFailureAnswer(error, "Could not print");
    }
  });
}
