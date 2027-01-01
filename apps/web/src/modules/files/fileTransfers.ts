// @effect-diagnostics globalTimers:off
import { useSyncExternalStore } from "react";

import type { AttachmentView } from "@airdust/contracts";

import {
  type DesktopAttachmentResult,
  type DesktopSystemSettingsPane,
  desktopFiles,
  type FileProgress,
  type FileRef,
  openExternalLink,
} from "../../window/desktopHost.ts";
import { downloadInBrowser } from "./browserDownload.ts";

/** A file on its way, recently saved, or one that did not come. */
export type FileTransfer =
  | ({ readonly state: "running"; readonly action: "open" | "save" } & FileProgress)
  | { readonly state: "saved"; readonly isConfirmed: boolean }
  | {
      readonly state: "failed";
      readonly action: "open" | "save";
      /** What to do about it, when Airdust foresaw it. */
      readonly reason: string | undefined;
      /** The page of System Settings where the person can allow it. */
      readonly settings: DesktopSystemSettingsPane | undefined;
    };

/** A file that comes at once never shows as being on its way. */
const NOTICED_AFTER_MS = 400;
const SAVED_SHOWS_MS = 2_000;

const transfers = new Map<string, FileTransfer>();
const savedTimers = new Map<string, ReturnType<typeof setTimeout>>();
const inFlight = new Map<string, "open" | "save">();
const browserAborts = new Map<string, AbortController>();
const listeners = new Set<() => void>();
let isListeningToDesktop = false;

function toKey({ itemId, partId }: FileRef): string {
  return JSON.stringify([itemId, partId]);
}

function clearSavedTimer(key: string): void {
  const existing = savedTimers.get(key);
  if (existing === undefined) return;
  clearTimeout(existing);
  savedTimers.delete(key);
}

function setTransfer(file: FileRef, transfer: FileTransfer | undefined): void {
  const key = toKey(file);
  clearSavedTimer(key);
  if (transfer === undefined) transfers.delete(key);
  else transfers.set(key, transfer);
  if (transfer?.state === "saved") {
    savedTimers.set(
      key,
      setTimeout(() => {
        savedTimers.delete(key);
        if (transfers.get(key)?.state === "saved") setTransfer(file, undefined);
      }, SAVED_SHOWS_MS),
    );
  }
  listeners.forEach((listener) => listener());
}

function listenToDesktop(): void {
  const desktop = desktopFiles();
  if (isListeningToDesktop || desktop === undefined) return;
  isListeningToDesktop = true;
  desktop.onAttachmentProgress(({ itemId, partId, ...progress }) => {
    const ref = { itemId, partId };
    const action = inFlight.get(toKey(ref));
    if (action !== undefined) setTransfer(ref, { state: "running", action, ...progress });
  });
}

async function askBrowser(
  file: FileRef,
  action: "open" | "save",
): Promise<DesktopAttachmentResult> {
  const abort = new AbortController();
  browserAborts.set(toKey(file), abort);
  const result = await downloadInBrowser(file, {
    signal: abort.signal,
    onProgress: (progress) => setTransfer(file, { state: "running", action, ...progress }),
  });
  browserAborts.delete(toKey(file));
  return result;
}

function nextTransferState(
  action: "open" | "save",
  result: DesktopAttachmentResult,
  isConfirmed: boolean,
): FileTransfer | undefined {
  if (!result.ok) {
    if (result.isCancelled === true) return undefined;
    const { isKnown, error, settings } = result;
    return { state: "failed", action, reason: isKnown === true ? error : undefined, settings };
  }
  return action === "save" ? { state: "saved", isConfirmed } : undefined;
}

async function track(
  file: FileRef,
  action: "open" | "save",
  start: () => Promise<DesktopAttachmentResult>,
  isConfirmed: boolean,
): Promise<DesktopAttachmentResult> {
  const key = toKey(file);
  const runningAction = inFlight.get(key);
  if (runningAction !== undefined) {
    if (runningAction === action) return { ok: false, isCancelled: true };
    return {
      ok: false,
      isKnown: true,
      error:
        runningAction === "save"
          ? "Wait for the download to finish before opening"
          : "This file is already opening",
    };
  }
  inFlight.set(key, action);
  setTransfer(file, undefined);
  const timer = setTimeout(() => {
    if (!transfers.has(key)) setTransfer(file, { state: "running", action, receivedBytes: 0 });
  }, NOTICED_AFTER_MS);
  try {
    const result: DesktopAttachmentResult = await start().catch(() => ({
      ok: false,
      error: "Could not download the file",
    }));
    setTransfer(file, nextTransferState(action, result, isConfirmed));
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
    () => desktopFiles()?.openAttachment({ ...file, mode }) ?? askBrowser(file, "open"),
    false,
  );
}

/** Saves a file to Downloads and shows it in Finder. */
export function saveFile(file: FileRef): Promise<DesktopAttachmentResult> {
  listenToDesktop();
  const desktop = desktopFiles();
  return track(
    file,
    "save",
    () => desktop?.saveAttachment(file) ?? askBrowser(file, "save"),
    desktop !== undefined,
  );
}

/** Opens a shared file where it was shared from, when it was not handed out here. */
export function openLinkInstead(
  { webUrl }: Pick<AttachmentView, "webUrl">,
  result: DesktopAttachmentResult,
): boolean {
  if (result.isRefused !== true || webUrl === undefined) return false;
  openExternalLink(webUrl);
  return true;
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

/** Whether a file says itself why it did not come. */
export function hasFailureReason(file: FileRef): boolean {
  const transfer = transfers.get(toKey(file));
  return transfer?.state === "failed" && transfer.reason !== undefined;
}

/** Follows a file on its way. */
export function useFileTransfer(file: FileRef): FileTransfer | undefined {
  return useSyncExternalStore(subscribe, () => transfers.get(toKey(file)));
}
