// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off globalTimers:off
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { DaemonEndpoint } from "../daemon/daemonProcess.ts";
import { readRequestFailure, readTransferFailure, SERVICE_DOWN } from "./attachmentFailure.ts";

const TEMP_ROOT_NAME = "Airdust Attachments";
const ANSWER_TIMEOUT_MS = 25_000;
const PROGRESS_EVERY_MS = 200;

/** How much of a file is here. The total is missing when its provider does not say. */
export interface AttachmentProgress {
  readonly receivedBytes: number;
  readonly totalBytes?: number | undefined;
}

export interface DownloadedAttachment {
  readonly filename: string;
  /** Inside a folder of its own under the temporary folder. */
  readonly filePath: string;
}

function attachmentTempRoot(): string {
  return NodePath.join(NodeOS.tmpdir(), TEMP_ROOT_NAME);
}

/** Clears stale previewed attachment copies created during prior app sessions. */
export function clearAttachmentTempDir(): void {
  try {
    NodeFS.rmSync(attachmentTempRoot(), { recursive: true, force: true });
  } catch {
    void 0;
  }
}

function truncateUtf8Bytes(input: string, maxBytes: number): string {
  let out = "";
  let used = 0;
  for (const ch of input) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (used + chBytes > maxBytes) break;
    out += ch;
    used += chBytes;
  }
  return out;
}

/** Makes a name safe for a file, without folders, hidden names or control characters. */
export function sanitizeSafeBasename(raw: string): string {
  const base = NodePath.basename(raw.replace(/\\/g, "/"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/^[\s.]+/, "")
    .trim();
  const safe = truncateUtf8Bytes(base, 180).trim();
  if (safe.length === 0 || safe === "." || safe === "..") {
    return "attachment";
  }
  return safe;
}

function readFilename(response: Response): string {
  const rawName = response.headers.get("x-airdust-filename") ?? "attachment";
  try {
    return sanitizeSafeBasename(decodeURIComponent(rawName));
  } catch {
    return sanitizeSafeBasename(rawName);
  }
}

/** Whether a path is really inside a folder, also after following links. */
export function isInsideDir(rootDir: string, candidatePath: string): boolean {
  const rootReal = NodeFS.realpathSync(rootDir);
  const candReal = NodeFS.realpathSync(candidatePath);
  return candReal === rootReal || candReal.startsWith(`${rootReal}${NodePath.sep}`);
}

function createTempPath(filename: string): string {
  const root = attachmentTempRoot();
  NodeFS.mkdirSync(root, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(root, 0o700);
  const subDir = NodePath.join(root, NodeCrypto.randomBytes(8).toString("hex"));
  NodeFS.mkdirSync(subDir, { mode: 0o700 });
  if (!isInsideDir(root, subDir)) throw new Error("Attachment path escaped temp directory");
  return NodePath.join(subDir, filename);
}

/** Writes a private temporary file that is cleared when the app starts again. */
export function writeTempFile(filename: string, bytes: Buffer): string {
  const filePath = createTempPath(filename);
  try {
    NodeFS.writeFileSync(filePath, bytes, { flag: "wx", mode: 0o600 });
    return filePath;
  } catch (err) {
    discardDownload(filePath);
    throw err;
  }
}

/** Removes a downloaded copy with the folder that was made for it. */
export function discardDownload(filePath: string): void {
  NodeFS.rmSync(NodePath.dirname(filePath), { recursive: true, force: true });
}

/** Passes a file on as it comes in, and tells now and then how far it is. */
function countBytes(totalBytes: number | undefined, onProgress: (p: AttachmentProgress) => void) {
  return async function* count(source: AsyncIterable<Uint8Array>) {
    let receivedBytes = 0;
    let toldAtMs = Date.now();
    for await (const chunk of source) {
      receivedBytes += chunk.byteLength;
      if (Date.now() - toldAtMs >= PROGRESS_EVERY_MS) {
        toldAtMs = Date.now();
        onProgress({ receivedBytes, totalBytes });
      }
      yield chunk;
    }
  };
}

async function askForAttachment(url: string, uiToken: string, signal: AbortSignal) {
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: { "x-airdust-ui-token": uiToken },
      signal: AbortSignal.any([signal, late.signal]),
    });
  } catch (err) {
    if (late.signal.aborted) throw new KnownFailure("The file takes too long to come. Try again");
    throw readRequestFailure(err);
  } finally {
    clearTimeout(timer);
  }
}

/** Reads why the daemon did not hand out a file. Nothing means that it is not there to be read. */
function readRefusal(status: number): "refused" | undefined {
  if (status === 403) return "refused";
  if (status === 404) return undefined;
  if (status === 401) throw new KnownFailure(SERVICE_DOWN);
  if (status === 502 || status === 503) {
    throw new KnownFailure(
      "The file did not come in. Try again in a moment, or open it in the app it came from",
    );
  }
  throw new Error("The attachment could not be read");
}

/**
 * Downloads a file to a folder of its own. Returns nothing when it is not there to be read, or that
 * its provider refused it.
 */
export async function downloadAttachment(
  daemon: DaemonEndpoint,
  file: { readonly itemId: string; readonly partId: string },
  options: {
    readonly signal: AbortSignal;
    readonly onProgress: (progress: AttachmentProgress) => void;
  },
): Promise<DownloadedAttachment | "refused" | undefined> {
  const { itemId, partId } = file;
  const { signal, onProgress } = options;
  const url = `http://127.0.0.1:${String(daemon.port)}/api/attachments/${encodeURIComponent(itemId)}/${encodeURIComponent(partId)}`;
  const response = await askForAttachment(url, daemon.uiToken, signal);
  if (!response.ok || response.body === null) {
    await response.body?.cancel();
    return readRefusal(response.status);
  }
  const filename = readFilename(response);
  let filePath: string;
  try {
    filePath = createTempPath(filename);
  } catch (err) {
    await response.body.cancel();
    throw readTransferFailure(err);
  }
  const totalBytes = Number(response.headers.get("content-length")) || undefined;
  try {
    await NodeStreamPromises.pipeline(
      NodeStream.Readable.from(response.body),
      countBytes(totalBytes, onProgress),
      NodeFS.createWriteStream(filePath, { flags: "wx", mode: 0o600 }),
      { signal },
    );
  } catch (err) {
    discardDownload(filePath);
    throw readTransferFailure(err);
  }
  return { filename, filePath };
}
