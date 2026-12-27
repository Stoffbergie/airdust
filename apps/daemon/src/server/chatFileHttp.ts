// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import type * as NodeHttp from "node:http";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";

import { readFileType } from "@airdust/shared/fileTypes";

import { waitForFirstChatListing } from "../adapters/chatOpenedConversations.ts";
import { noteChatProblem } from "../adapters/chatReach.ts";
import { findUsableConversation } from "../adapters/chatReading.ts";
import { findStoredChatFile } from "../store/chatFiles.ts";
import { findLinkPicture } from "../store/chatMessageBody.ts";
import {
  keepFile,
  type KeptFilePlace,
  type KeptFilesSource,
  MAX_KEPT_FILE_BYTES,
  mayKeepFiles,
  openKeptFile,
  readKeptFile,
  readKeptFilesClearCount,
} from "../store/keptFiles.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isWholeFile, readSentPart } from "./byteRange.ts";
import { buildFileHeaders, canShowInline, isReadByWindow, isShownByWindow } from "./fileHeaders.ts";
import { sendJson } from "./httpHelpers.ts";

const ANSWER_TIMEOUT_MS = 20_000;
const SILENCE_TIMEOUT_MS = 30_000;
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
  readonly accountId: string;
  readonly containerId: string;
  readonly url?: string | undefined;
  readonly previewUrl?: string | undefined;
}

interface FileExchange {
  readonly source: KeptFilesSource;
  readonly itemId: string;
  readonly partId: string;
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
    return { name: "Preview", mimeType: "image/*", ...picture };
  }
  const file = findStoredChatFile(db, itemId, partId);
  return file && { ...file, ...file.place, mimeType: readFileType(file) };
}

/** What a file is: by its message when the window reads it, else by its answer or kept copy. */
function findType(file: ChatFileSource, saidType: string): string {
  if (isReadByWindow(file.mimeType)) return file.mimeType;
  return readFileType({ name: file.name, mimeType: saidType });
}

const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|bmp|svg|avif|heic|ico|tiff?)$/i;

/** Names a pasted picture after what it turned out to be, so it opens once it is saved. */
function nameFile(file: ChatFileSource, mimeType: string): string {
  if (file.mimeType !== "image/*" || !mimeType.startsWith("image/")) return file.name;
  const extension = mimeType
    .slice("image/".length)
    .replace("jpeg", "jpg")
    .replace("svg+xml", "svg");
  const base = file.name.replace(IMAGE_EXTENSION_RE, "");
  return `${base}.${extension}`;
}

/** Reads a file as it is wanted, and gives up when its provider sends nothing for a while. */
async function* readWhileComing(
  body: ReadableStream<Uint8Array>,
  abort: AbortController,
  onChunk?: (chunk: Uint8Array) => void,
) {
  const reader = body.getReader();
  const stopReading = () => void reader.cancel().catch(() => undefined);
  abort.signal.addEventListener("abort", stopReading, { once: true });
  try {
    for (;;) {
      const timer = setTimeout(() => abort.abort(), SILENCE_TIMEOUT_MS);
      const { done, value } = await reader.read().finally(() => clearTimeout(timer));
      if (done) return;
      onChunk?.(value);
      yield value;
    }
  } finally {
    stopReading();
  }
}

/** Sends a file the window can only show as a whole, when it is what it says it is. */
async function sendReadFile(
  { res, abort }: RunningExchange,
  file: { readonly filename: string; readonly mimeType: string; readonly bytes: Buffer },
): Promise<void> {
  const { filename, mimeType, bytes } = file;
  if (!canShowInline(mimeType, bytes)) {
    sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
    return;
  }
  res.writeHead(200, {
    ...buildFileHeaders({ filename, mimeType, isInline: true, bytes }),
    "content-length": String(bytes.length),
  });
  await NodeStreamPromises.pipeline([bytes], res, { signal: abort.signal });
}

async function tryServeKept(
  file: ChatFileSource,
  exchange: RunningExchange,
  place: KeptFilePlace,
): Promise<boolean> {
  const { parsedUrl, req, res, abort } = exchange;
  const kept = await openKeptFile(place);
  if (kept === undefined) return false;
  const { handle, filename, sizeBytes, startsAt } = kept;
  const mimeType = findType(file, kept.mimeType);
  const isInline = parsedUrl.searchParams.get("inline") === "1";
  if (isReadWhole(file, parsedUrl)) {
    const bytes = await readKeptFile(kept).catch(() => undefined);
    if (bytes === undefined) return false;
    await sendReadFile(exchange, { filename, mimeType, bytes }).catch(() => undefined);
    return true;
  }
  if (isInline && !isShownByWindow(mimeType)) {
    await handle.close().catch(() => undefined);
    sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
    return true;
  }
  const part = readSentPart(req.headers.range, sizeBytes);
  if (part === "invalid") {
    await handle.close().catch(() => undefined);
    res.writeHead(416, { "content-range": `bytes */${String(sizeBytes)}` }).end();
    return true;
  }
  const headers = buildFileHeaders({ filename, mimeType, isInline });
  res.writeHead(part.status, { ...headers, ...part.headers });
  const stream = handle.createReadStream({
    start: startsAt + part.start,
    end: startsAt + part.end,
  });
  await NodeStreamPromises.pipeline(stream, res, { signal: abort.signal }).catch(() => undefined);
  return true;
}

/** Collects a file while it is passed on, to keep it once all of it was sent. */
function createCollector(place: KeptFilePlace) {
  const clearCount = readKeptFilesClearCount();
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  return {
    record: (chunk: Uint8Array) => {
      size += chunk.byteLength;
      if (size <= MAX_KEPT_FILE_BYTES) chunks.push(chunk);
      else chunks.length = 0;
    },
    isTooLarge: () => size > MAX_KEPT_FILE_BYTES,
    readAll: () => Buffer.concat(chunks),
    save: async (filename: string, mimeType: string) => {
      if (size > MAX_KEPT_FILE_BYTES) return;
      await keepFile(place, { filename, mimeType, bytes: Buffer.concat(chunks) }, clearCount);
    },
  };
}

async function sayPastEnd(response: Response, res: NodeHttp.ServerResponse): Promise<void> {
  await response.body?.cancel();
  const length = response.headers.get("content-range");
  res.writeHead(416, length === null ? {} : { "content-range": length }).end();
}

function isReadWhole({ mimeType }: ChatFileSource, parsedUrl: URL): boolean {
  return parsedUrl.searchParams.get("inline") === "1" && isReadByWindow(mimeType);
}

/** Reads a whole file, or nothing of one that is too large to show. */
async function readWithinLimit(
  { body, headers }: Response,
  collector: ReturnType<typeof createCollector>,
  abort: AbortController,
): Promise<Buffer | undefined> {
  if (Number(headers.get("content-length")) > MAX_KEPT_FILE_BYTES) {
    await body?.cancel();
    return undefined;
  }
  if (body !== null) {
    for await (const chunk of readWhileComing(body, abort)) {
      collector.record(chunk);
      if (collector.isTooLarge()) return undefined;
    }
  }
  abort.signal.throwIfAborted();
  return collector.readAll();
}

async function readThenSend(
  response: Response,
  { name: filename, mimeType }: ChatFileSource,
  exchange: RunningExchange,
  place: KeptFilePlace,
): Promise<void> {
  const collector = createCollector(place);
  const bytes = await readWithinLimit(response, collector, exchange.abort);
  if (bytes === undefined) {
    sendJson(exchange.res, 415, { ok: false, error: "This file is too large" });
    return;
  }
  await sendReadFile(exchange, { filename, mimeType, bytes });
  await collector.save(filename, mimeType);
}

async function passOn(
  response: Response,
  file: ChatFileSource,
  exchange: RunningExchange,
  place: KeptFilePlace,
): Promise<void> {
  const { parsedUrl, res, abort } = exchange;
  const mimeType = findType(file, response.headers.get("content-type") ?? "");
  const isInline = parsedUrl.searchParams.get("inline") === "1";
  if (response.body === null || (isInline && !isShownByWindow(mimeType))) {
    await response.body?.cancel();
    sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
    return;
  }
  for (const name of PASSED_ON_HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) res.setHeader(name, value);
  }
  const filename = nameFile(file, mimeType);
  res.writeHead(
    response.status === 206 ? 206 : 200,
    buildFileHeaders({ filename, mimeType, isInline }),
  );
  const isWhole = isWholeFile(response.status, response.headers.get("content-range"));
  const collector = isWhole && mayKeepFiles(place.source) ? createCollector(place) : undefined;
  const source = NodeStream.Readable.from(readWhileComing(response.body, abort, collector?.record));
  await NodeStreamPromises.pipeline(source, res, { signal: abort.signal });
  await collector?.save(filename, mimeType);
}

async function sendAnswer(
  response: Response,
  file: ChatFileSource,
  exchange: RunningExchange,
  place: KeptFilePlace,
): Promise<void> {
  if (response.status === 416) return sayPastEnd(response, exchange.res);
  if (isReadWhole(file, exchange.parsedUrl)) return readThenSend(response, file, exchange, place);
  return passOn(response, file, exchange, place);
}

/** Asks Teams or Slack for a file and passes it on as it comes in, unless it is kept on this Mac. */
export async function serveChatFile(
  file: ChatFileSource | undefined,
  exchange: FileExchange,
): Promise<void> {
  const { source, itemId, partId, parsedUrl, req, res } = exchange;
  const isPreview = parsedUrl.searchParams.get("size") === "preview";
  const url = isPreview ? (file?.previewUrl ?? file?.url) : file?.url;
  if (file === undefined || url === undefined) {
    sendJson(res, 404, { ok: false, error: "This file cannot be read here" });
    return;
  }
  const abort = new AbortController();
  runningFiles.add(abort);
  res.on("close", () => {
    runningFiles.delete(abort);
    if (!res.writableFinished) abort.abort();
  });
  const running = { ...exchange, abort };
  const name = [itemId, partId, url].join("\0");
  const place = { source, owner: file.accountId, name };
  if (await tryServeKept(file, running, place)) return;
  await waitForFirstChatListing(file.containerId, abort.signal);
  const conversation = findUsableConversation(file.containerId, source.store);
  if (conversation === undefined || abort.signal.aborted) {
    sendJson(res, 503, { ok: false, error: "Not connected" });
    return;
  }
  const { driver } = conversation;
  const timer = setTimeout(() => abort.abort(), ANSWER_TIMEOUT_MS);
  try {
    const range = isReadWhole(file, parsedUrl) ? undefined : req.headers.range;
    const isWebPage = file.mimeType === "text/html";
    const request = { range, isWebPage, signal: abort.signal };
    const response = await driver.fetchFile(url, request);
    clearTimeout(timer);
    await sendAnswer(response, file, running, place);
  } catch (err) {
    clearTimeout(timer);
    noteChatProblem(driver.accountId, err);
    if (res.headersSent) res.destroy();
    else sendJson(res, 502, { ok: false, error: "The file could not be read" });
  }
}
