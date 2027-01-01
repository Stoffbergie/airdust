// @effect-diagnostics globalFetch:off globalDate:off globalTimers:off
import { fetchFromDaemon } from "@airdust/client-runtime/daemonClient";
import { KnownFailure, toFailureAnswer } from "@airdust/shared/app/knownFailure";

import type { DesktopAttachmentResult, FileProgress, FileRef } from "../../window/desktopHost.ts";

const NOT_HERE = "This file is not here yet";
const NOT_HANDED_OVER =
  "The file did not come in. Try again in a moment, or open it in the app it came from";
/** What to say when a file was refused, is not there, or its provider did not hand it over. */
const FORESEEN_ANSWERS = new Map([
  [403, NOT_HERE],
  [404, NOT_HERE],
  [502, NOT_HANDED_OVER],
  [503, NOT_HANDED_OVER],
]);
const NOT_DOWNLOADED = "Could not download attachment";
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
    const response = await fetchFromDaemon(url, { signal: options.signal });
    if (!response.ok) {
      const isRefused = response.status === 403;
      const foreseen = FORESEEN_ANSWERS.get(response.status);
      return {
        ok: false,
        isRefused,
        isKnown: foreseen !== undefined,
        error: foreseen ?? NOT_DOWNLOADED,
      };
    }
    const filename = readFilename(response);
    const bytes = await readBytes(response, options.onProgress).catch(() => {
      throw new KnownFailure("The download stopped halfway. Try again");
    });
    handToBrowser(bytes, filename);
    return { ok: true, filename };
  } catch (err) {
    if (options.signal.aborted) return { ok: false, isCancelled: true };
    return toFailureAnswer(err, NOT_DOWNLOADED);
  }
}
