// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import type * as NodeHttp from "node:http";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";

import { noteChatProblem } from "../adapters/chatReach.ts";
import { findUsableConversation } from "../adapters/chatReading.ts";
import { findStoredChatFile } from "../store/chatFiles.ts";
import { findLinkPicture } from "../store/chatMessageBody.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { buildFileHeaders } from "./fileHeaders.ts";
import { sendJson } from "./httpHelpers.ts";

const ANSWER_TIMEOUT_MS = 20_000;
const SILENCE_TIMEOUT_MS = 30_000;
/** What the window can show or play by itself. A drawing in text is not among them. */
const SHOWN_TYPES = /^(?:image\/(?:png|jpeg|gif|webp|avif)|video\/[\w.-]+|audio\/[\w.-]+)$/;
const PASSED_ON_HEADERS = ["content-length", "content-range", "accept-ranges"];

const runningFiles = new Set<AbortController>();

/** Ends every file that is still coming in. */
export function endChatFiles(): void {
  for (const running of runningFiles) running.abort();
}

/** A file or link picture of a chat message, before it is asked for. */
interface ChatFileSource {
  readonly name: string;
  readonly mimeType: string;
  readonly containerId: string;
  readonly url?: string | undefined;
  readonly previewUrl?: string | undefined;
}

interface FileExchange {
  readonly parsedUrl: URL;
  readonly req: NodeHttp.IncomingMessage;
  readonly res: NodeHttp.ServerResponse;
}

interface RunningExchange extends FileExchange {
  readonly abort: AbortController;
}

/** Finds a file or link picture in a chat message, or nothing when it may not be read. */
export function findChatFile(
  { db }: StoreDb,
  { itemId, partId }: { readonly itemId: string; readonly partId: string },
): ChatFileSource | undefined {
  const picture = findLinkPicture(db, itemId, partId);
  if (picture !== undefined) {
    const { url, containerId } = picture;
    return { name: "Preview", mimeType: "image/*", containerId, previewUrl: url };
  }
  const file = findStoredChatFile(db, itemId, partId);
  return file && { ...file, ...file.place };
}

function readMimeType(response: Response): string {
  const [mimeType = ""] = (response.headers.get("content-type") ?? "").split(";");
  return mimeType.trim().toLowerCase();
}

/** Names a pasted picture after what it turned out to be, so it opens once it is saved. */
function nameFile(file: ChatFileSource, mimeType: string): string {
  if (file.mimeType !== "image/*" || !mimeType.startsWith("image/")) return file.name;
  return `${file.name}.${mimeType.slice("image/".length).replace("jpeg", "jpg")}`;
}

/** Reads a file as it is wanted, and gives up when its provider sends nothing for a while. */
async function* readWhileComing(body: ReadableStream<Uint8Array>, abort: AbortController) {
  const reader = body.getReader();
  const stopReading = () => void reader.cancel().catch(() => undefined);
  abort.signal.addEventListener("abort", stopReading, { once: true });
  for (;;) {
    const timer = setTimeout(() => abort.abort(), SILENCE_TIMEOUT_MS);
    const { done, value } = await reader.read().finally(() => clearTimeout(timer));
    if (done) return;
    yield value;
  }
}

async function passOn(
  response: Response,
  file: ChatFileSource,
  { parsedUrl, res, abort }: RunningExchange,
): Promise<void> {
  const mimeType = readMimeType(response);
  const isInline = parsedUrl.searchParams.get("inline") === "1";
  if (response.status === 416) {
    await response.body?.cancel();
    const length = response.headers.get("content-range");
    res.writeHead(416, length === null ? {} : { "content-range": length }).end();
    return;
  }
  if (response.body === null || (isInline && !SHOWN_TYPES.test(mimeType))) {
    await response.body?.cancel();
    sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
    return;
  }
  for (const name of PASSED_ON_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) res.setHeader(name, value);
  }
  res.writeHead(
    response.status === 206 ? 206 : 200,
    buildFileHeaders({ filename: nameFile(file, mimeType), mimeType, isInline }),
  );
  const source = NodeStream.Readable.from(readWhileComing(response.body, abort));
  await NodeStreamPromises.pipeline(source, res, { signal: abort.signal });
}

/** Asks Teams or Slack for a file and passes it on as it comes in, or for as long as it is wanted. */
export async function serveChatFile(
  file: ChatFileSource | undefined,
  exchange: FileExchange,
): Promise<void> {
  const { parsedUrl, req, res } = exchange;
  const isPreview = parsedUrl.searchParams.get("size") === "preview";
  const url = isPreview ? (file?.previewUrl ?? file?.url) : file?.url;
  if (file === undefined || url === undefined) {
    sendJson(res, 404, { ok: false, error: "This file cannot be read here" });
    return;
  }
  const conversation = findUsableConversation(file.containerId);
  if (conversation === undefined) {
    sendJson(res, 503, { ok: false, error: "Not connected" });
    return;
  }
  const { driver } = conversation;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ANSWER_TIMEOUT_MS);
  runningFiles.add(abort);
  res.on("close", () => {
    runningFiles.delete(abort);
    abort.abort();
  });
  try {
    const { range } = req.headers;
    const isWebPage = file.mimeType === "text/html";
    const request = { range, isWebPage, signal: abort.signal };
    const response = await driver.fetchFile(url, request);
    clearTimeout(timer);
    await passOn(response, file, { ...exchange, abort });
  } catch (err) {
    clearTimeout(timer);
    noteChatProblem(driver.accountId, err);
    if (res.headersSent) res.destroy();
    else sendJson(res, 502, { ok: false, error: "The file could not be read" });
  }
}
