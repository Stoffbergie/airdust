// @effect-diagnostics globalTimers:off
import { useSyncExternalStore } from "react";

import { downloadInBrowser } from "./browserDownload.ts";
import {
  type DesktopAttachmentResult,
  desktopFiles,
  type FileProgress,
  type FileRef,
} from "./desktopHost.ts";

/** A file on its way, once that takes long enough to notice, or one that did not come. */
export type FileTransfer =
  | ({ readonly state: "running" } & FileProgress)
  | { readonly state: "failed"; readonly action: "open" | "save" };

/** A file that comes at once never shows as being on its way. */
const NOTICED_AFTER_MS = 400;

const transfers = new Map<string, FileTransfer>();
const inFlight = new Set<string>();
const browserAborts = new Map<string, AbortController>();
const listeners = new Set<() => void>();
let isListeningToDesktop = false;

function toKey({ itemId, partId }: FileRef): string {
  return JSON.stringify([itemId, partId]);
}

function setTransfer(file: FileRef, transfer: FileTransfer | undefined): void {
  const key = toKey(file);
  if (transfer === undefined) transfers.delete(key);
  else transfers.set(key, transfer);
  listeners.forEach((listener) => listener());
}

function listenToDesktop(): void {
  const desktop = desktopFiles();
  if (isListeningToDesktop || desktop === undefined) return;
  isListeningToDesktop = true;
  desktop.onAttachmentProgress(({ itemId, partId, ...progress }) => {
    const ref = { itemId, partId };
    if (inFlight.has(toKey(ref))) setTransfer(ref, { state: "running", ...progress });
  });
}

async function askBrowser(file: FileRef): Promise<DesktopAttachmentResult> {
  const abort = new AbortController();
  browserAborts.set(toKey(file), abort);
  const result = await downloadInBrowser(file, {
    signal: abort.signal,
    onProgress: (progress) => setTransfer(file, { state: "running", ...progress }),
  });
  browserAborts.delete(toKey(file));
  return result;
}

async function track(
  file: FileRef,
  action: "open" | "save",
  start: () => Promise<DesktopAttachmentResult>,
): Promise<DesktopAttachmentResult> {
  const key = toKey(file);
  if (inFlight.has(key)) return { ok: false, isCancelled: true };
  inFlight.add(key);
  setTransfer(file, undefined);
  const timer = setTimeout(() => {
    if (!transfers.has(key)) setTransfer(file, { state: "running", receivedBytes: 0 });
  }, NOTICED_AFTER_MS);
  try {
    const result: DesktopAttachmentResult = await start().catch(() => ({
      ok: false,
      error: "Could not download the file",
    }));
    const hasFailed = !result.ok && result.isCancelled !== true;
    setTransfer(file, hasFailed ? { state: "failed", action } : undefined);
    return result;
  } finally {
    clearTimeout(timer);
    inFlight.delete(key);
  }
}

/** Opens a file in its app, or shows it in Quick Look. */
export function openFile(
  file: FileRef,
  mode: "quickLook" | "open",
): Promise<DesktopAttachmentResult> {
  listenToDesktop();
  return track(
    file,
    "open",
    () => desktopFiles()?.openAttachment({ ...file, mode }) ?? askBrowser(file),
  );
}

/** Saves a file to Downloads and shows it in Finder. */
export function saveFile(file: FileRef): Promise<DesktopAttachmentResult> {
  listenToDesktop();
  return track(file, "save", () => desktopFiles()?.saveAttachment(file) ?? askBrowser(file));
}

/** Stops a file that is on its way. Nothing of it is kept. */
export function cancelFile(file: FileRef): void {
  browserAborts.get(toKey(file))?.abort();
  void desktopFiles()?.cancelAttachment(file);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Follows a file on its way. */
export function useFileTransfer(file: FileRef): FileTransfer | undefined {
  return useSyncExternalStore(subscribe, () => transfers.get(toKey(file)));
}
