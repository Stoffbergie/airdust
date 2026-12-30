// @effect-diagnostics globalFetch:off globalDate:off globalTimers:off
import type { DesktopAttachmentResult, FileProgress, FileRef } from "./desktopHost.ts";

/** Refused, not there, or its provider did not hand it over. */
const FORESEEN_STATUSES = new Set([403, 404, 502, 503]);
const PROGRESS_EVERY_MS = 200;
const RELEASE_AFTER_MS = 10_000;

function readFilename(response: Response): string {
  const rawName = response.headers.get("x-airdust-filename") ?? "attachment";
  try {
    return decodeURIComponent(rawName);
  } catch {
    return rawName;
  }
}

async function readBytes(
  response: Response,
  onProgress: (progress: FileProgress) => void,
): Promise<Blob> {
  if (response.body === null) return response.blob();
  const totalBytes = Number(response.headers.get("content-length")) || undefined;
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array<ArrayBuffer>> = [];
  let receivedBytes = 0;
  let toldAtMs = Date.now();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      if (totalBytes !== undefined && receivedBytes < totalBytes) {
        throw new Error("Incomplete download");
      }
      return new Blob(chunks);
    }
    chunks.push(value);
    receivedBytes += value.byteLength;
    if (Date.now() - toldAtMs >= PROGRESS_EVERY_MS) {
      toldAtMs = Date.now();
      onProgress({ receivedBytes, totalBytes });
    }
  }
}

function handToBrowser(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), RELEASE_AFTER_MS);
}

/** Downloads a file the way a browser does, for when Airdust runs outside its own window. */
export async function downloadInBrowser(
  { itemId, partId }: FileRef,
  options: {
    readonly signal: AbortSignal;
    readonly onProgress: (progress: FileProgress) => void;
  },
): Promise<DesktopAttachmentResult> {
  const url = `/api/attachments/${encodeURIComponent(itemId)}/${encodeURIComponent(partId)}`;
  try {
    const response = await fetch(url, { signal: options.signal });
    if (!response.ok) {
      const isRefused = response.status === 403;
      return {
        ok: false,
        isRefused,
        isKnown: FORESEEN_STATUSES.has(response.status),
        error: "This file is not here yet",
      };
    }
    const filename = readFilename(response);
    handToBrowser(await readBytes(response, options.onProgress), filename);
    return { ok: true, filename };
  } catch {
    if (options.signal.aborted) return { ok: false, isCancelled: true };
    return { ok: false, error: "Could not download attachment" };
  }
}
