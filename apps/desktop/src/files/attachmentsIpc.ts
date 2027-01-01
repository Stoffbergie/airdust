// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import { toFailureAnswer } from "@airdust/shared/app/knownFailure";

import type { DaemonEndpoint } from "../daemon/daemonProcess.ts";
import {
  discardDownload,
  downloadAttachment,
  type DownloadedAttachment,
  isInsideDir,
} from "./attachmentDownload.ts";
import { readSaveFailure, SaveNotAllowed, SERVICE_DOWN } from "./attachmentFailure.ts";

const NOT_HERE = "This file is not on this Mac. Open it in the app it came from, then try again";
const REFUSED = "Airdust may not get this file. Open it in the app it came from";
const NO_APP = "No app opened this file. Save it, then choose an app in Finder";

const SAFE_OPEN_EXTENSIONS = new Set<string>([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".heic",
  ".tiff",
  ".tif",
  ".txt",
  ".csv",
  ".json",
  ".md",
  ".rtf",
  ".docx",
  ".xlsx",
  ".pptx",
  ".pages",
  ".numbers",
  ".key",
  ".mp3",
  ".wav",
  ".m4a",
  ".mp4",
  ".mov",
  ".ics",
  ".vcf",
]);

function stampMacQuarantine(filePath: string): void {
  if (process.platform !== "darwin") return;
  try {
    const tsHex = Math.floor(Date.now() / 1000).toString(16);
    NodeChildProcess.execFileSync(
      "/usr/bin/xattr",
      ["-w", "com.apple.quarantine", `0081;${tsHex};Airdust;`, filePath],
      { stdio: "ignore", timeout: 1500 },
    );
  } catch {
    void 0;
  }
}

const savingPaths = new Set<string>();

function createExistsError(): NodeJS.ErrnoException {
  const err = new Error("Destination already exists") as NodeJS.ErrnoException;
  err.code = "EEXIST";
  return err;
}

async function publishPartToDownloads(
  partPath: string,
  filePath: string,
  savedPath: string,
): Promise<void> {
  try {
    await NodeFS.promises.link(partPath, savedPath);
  } catch (err) {
    const code = (err as { readonly code?: string }).code;
    if (code === "EPERM" || code === "ENOTSUP") {
      await NodeFS.promises.copyFile(filePath, savedPath, NodeFS.constants.COPYFILE_EXCL);
      return;
    }
    throw err;
  }
}

/** Moves or copies a downloaded file to Downloads without leaving a partial file at savedPath. */
async function moveFileToDownloads(
  filePath: string,
  savedPath: string,
  signal: AbortSignal,
): Promise<void> {
  if (savingPaths.has(savedPath)) throw createExistsError();
  savingPaths.add(savedPath);
  try {
    try {
      await NodeFS.promises.link(filePath, savedPath);
      return;
    } catch (err) {
      if ((err as { readonly code?: string }).code === "EEXIST") throw err;
    }
    const partPath = NodePath.join(
      NodePath.dirname(savedPath),
      `.airdust-${NodeCrypto.randomUUID().slice(0, 8)}.part`,
    );
    try {
      await NodeFS.promises.copyFile(filePath, partPath, NodeFS.constants.COPYFILE_EXCL);
      if (signal.aborted) throw new Error("Cancelled");
      await publishPartToDownloads(partPath, filePath, savedPath);
    } finally {
      await NodeFS.promises.rm(partPath, { force: true }).catch(() => undefined);
    }
  } finally {
    savingPaths.delete(savedPath);
  }
}

/** Places a downloaded file in Downloads next to existing names, keeping private permissions. */
async function copyToDownloads(
  { filename, filePath }: DownloadedAttachment,
  signal: AbortSignal,
): Promise<{
  readonly savedPath: string;
  readonly savedName: string;
}> {
  const downloadsDir = Electron.app.getPath("downloads");
  const ext = NodePath.extname(filename);
  const stem = ext.length > 0 ? filename.slice(0, -ext.length) : filename;
  for (let attempt = 1; attempt <= 99; attempt += 1) {
    const savedName = attempt === 1 ? filename : `${stem} ${String(attempt)}${ext}`;
    const savedPath = NodePath.join(downloadsDir, savedName);
    try {
      await moveFileToDownloads(filePath, savedPath, signal);
    } catch (err) {
      if ((err as { readonly code?: string }).code === "EEXIST") continue;
      throw err;
    }
    if (!isInsideDir(downloadsDir, savedPath)) {
      NodeFS.rmSync(savedPath, { force: true });
      throw new Error("Download path escaped Downloads directory");
    }
    stampMacQuarantine(savedPath);
    return { savedPath, savedName };
  }
  throw new Error("Could not allocate a unique filename in Downloads");
}

function parseAttachmentArgs(raw: unknown): {
  readonly itemId: string;
  readonly partId: string;
  readonly mode?: "quickLook" | "open" | undefined;
} | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj["itemId"] !== "string" || typeof obj["partId"] !== "string") return null;
  if (obj["itemId"].length === 0 || obj["partId"].length === 0) return null;
  const mode = obj["mode"] === "quickLook" || obj["mode"] === "open" ? obj["mode"] : undefined;
  return { itemId: obj["itemId"], partId: obj["partId"], mode };
}

type AttachmentArgs = NonNullable<ReturnType<typeof parseAttachmentArgs>>;

async function openDownloaded(
  { filename, filePath }: DownloadedAttachment,
  mode: AttachmentArgs["mode"],
  window: Electron.BrowserWindow | null,
) {
  const canOpenDirect =
    mode === "open" && SAFE_OPEN_EXTENSIONS.has(NodePath.extname(filename).toLowerCase());
  if (canOpenDirect) {
    const error = await Electron.shell.openPath(filePath);
    return error.length === 0
      ? { ok: true, filename, action: "opened" as const }
      : { ok: false, isKnown: true, error: NO_APP };
  }
  if (window !== null && !window.isDestroyed() && process.platform === "darwin") {
    window.previewFile(filePath, filename);
    return { ok: true, filename, action: "quickLook" as const };
  }
  Electron.shell.showItemInFolder(filePath);
  return { ok: true, filename, action: "revealed" as const };
}

async function saveDownloaded(file: DownloadedAttachment, signal: AbortSignal) {
  try {
    const { savedPath, savedName } = await copyToDownloads(file, signal).catch((err: unknown) => {
      throw readSaveFailure(err);
    });
    if (signal.aborted) {
      await NodeFS.promises.rm(savedPath, { force: true }).catch(() => undefined);
      return { ok: false, isCancelled: true };
    }
    Electron.shell.showItemInFolder(savedPath);
    return { ok: true, filename: savedName };
  } finally {
    discardDownload(file.filePath);
  }
}

const running = new Map<string, AbortController>();

function toKey({ itemId, partId }: AttachmentArgs): string {
  return JSON.stringify([itemId, partId]);
}

/** Registers the handlers that open a file, save it to Downloads, or stop doing so. */
export function registerAttachmentIpcHandlers(args: {
  readonly getDaemon: () => DaemonEndpoint | null;
  readonly getWindow: () => Electron.BrowserWindow | null;
}): void {
  const handleDownload = (
    channel: string,
    finish: (file: DownloadedAttachment, parsed: AttachmentArgs, signal: AbortSignal) => unknown,
  ) =>
    Electron.ipcMain.handle(channel, async (event, raw: unknown) => {
      const parsed = parseAttachmentArgs(raw);
      const daemon = args.getDaemon();
      if (parsed === null) return { ok: false, error: "Unavailable" };
      if (daemon === null) return { ok: false, isKnown: true, error: SERVICE_DOWN };
      const key = toKey(parsed);
      if (running.has(key)) return { ok: false, isCancelled: true };
      const abort = new AbortController();
      running.set(key, abort);
      const { itemId, partId } = parsed;
      try {
        const file = await downloadAttachment(daemon, parsed, {
          signal: abort.signal,
          onProgress: (progress) => {
            if (event.sender.isDestroyed()) return;
            event.sender.send("airdust:attachment-progress", { itemId, partId, ...progress });
          },
        });
        if (file === undefined || file === "refused") {
          const isRefused = file === "refused";
          return { ok: false, isRefused, isKnown: true, error: isRefused ? REFUSED : NOT_HERE };
        }
        stampMacQuarantine(file.filePath);
        if (abort.signal.aborted) {
          discardDownload(file.filePath);
          return { ok: false, isCancelled: true };
        }
        return await finish(file, parsed, abort.signal);
      } catch (err) {
        if (abort.signal.aborted) return { ok: false, isCancelled: true };
        const answer = toFailureAnswer(err, "Could not download the file");
        return err instanceof SaveNotAllowed
          ? { ...answer, settings: "files-and-folders" }
          : answer;
      } finally {
        running.delete(key);
      }
    });

  handleDownload("airdust:open-attachment", (file, { mode }) =>
    openDownloaded(file, mode, args.getWindow()),
  );
  handleDownload("airdust:save-attachment", (file, _parsed, signal) =>
    saveDownloaded(file, signal),
  );
  Electron.ipcMain.handle("airdust:cancel-attachment", (_event, raw: unknown) => {
    const parsed = parseAttachmentArgs(raw);
    if (parsed !== null) running.get(toKey(parsed))?.abort();
  });
}
