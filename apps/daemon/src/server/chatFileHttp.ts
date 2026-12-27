// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import type * as NodeHttp from "node:http";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";

import { waitForFirstChatListing } from "../adapters/chatOpenedConversations.ts";
import { noteChatProblem } from "../adapters/chatReach.ts";
import { findUsableConversation } from "../adapters/chatReading.ts";
import {
  chatFileCacheKey,
  MAX_CACHED_CHAT_FILE_BYTES,
  openCachedChatFile,
  readChatFileCacheGeneration,
  writeCachedChatFile,
} from "../store/chatFileCache.ts";
import { findStoredChatFile } from "../store/chatFiles.ts";
import { findLinkPicture } from "../store/chatMessageBody.ts";
import { readKeptFlags } from "../store/keepRange.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { buildFileHeaders, isShownByWindow } from "./fileHeaders.ts";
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
  readonly containerId: string;
  readonly url?: string | undefined;
  readonly previewUrl?: string | undefined;
}

interface CacheContext {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly itemId: string;
  readonly partId: string;
}

interface FileExchange {
  readonly store: StoreDb;
  readonly parsedUrl: URL;
  readonly req: NodeHttp.IncomingMessage;
  readonly res: NodeHttp.ServerResponse;
  readonly cache?: CacheContext | undefined;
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
    return { name: "Preview", mimeType: "image/*", containerId, url };
  }
  const file = findStoredChatFile(db, itemId, partId);
  return file && { ...file, ...file.place };
}

function readMimeType(response: Response): string {
  const [mimeType = ""] = (response.headers.get("content-type") ?? "").split(";");
  return mimeType.trim().toLowerCase();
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
  for (;;) {
    const timer = setTimeout(() => abort.abort(), SILENCE_TIMEOUT_MS);
    const { done, value } = await reader.read().finally(() => clearTimeout(timer));
    if (done) return;
    onChunk?.(value);
    yield value;
  }
}

async function tryServeFromCache(
  exchange: FileExchange,
  cacheKey: string | undefined,
): Promise<boolean> {
  const { parsedUrl, req, res, cache } = exchange;
  if (
    cache === undefined ||
    cacheKey === undefined ||
    req.headers.range !== undefined ||
    !readKeptFlags(cache.store).keepFiles
  ) {
    return false;
  }
  const hit = await openCachedChatFile(cache.dataDir, cacheKey);
  if (hit === undefined) return false;
  const isInline = parsedUrl.searchParams.get("inline") === "1";
  if (isInline && !isShownByWindow(hit.mimeType)) {
    await hit.handle.close().catch(() => undefined);
    sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
    return true;
  }
  res.writeHead(200, {
    ...buildFileHeaders({ filename: hit.filename, mimeType: hit.mimeType, isInline }),
    "content-length": String(hit.sizeBytes),
  });
  const stream = hit.handle.createReadStream({ autoClose: true });
  await NodeStreamPromises.pipeline(stream, res).catch(() => undefined);
  return true;
}

function createCacheCollector(
  exchange: RunningExchange,
  responseStatus: number,
  cacheKey: string | undefined,
) {
  const { req, cache } = exchange;
  const enabled =
    cache !== undefined &&
    cacheKey !== undefined &&
    responseStatus === 200 &&
    req.headers.range === undefined &&
    readKeptFlags(cache.store).keepFiles;
  if (!enabled) return undefined;
  const generation = readChatFileCacheGeneration();
  const chunks: Array<Uint8Array> = [];
  let cachedBytes = 0;
  let overflow = false;
  return {
    record: (chunk: Uint8Array) => {
      if (overflow) return;
      cachedBytes += chunk.byteLength;
      if (cachedBytes > MAX_CACHED_CHAT_FILE_BYTES) {
        overflow = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    },
    save: async (filename: string, mimeType: string) => {
      if (overflow || chunks.length === 0 || !readKeptFlags(cache.store).keepFiles) return;
      await writeCachedChatFile(
        { dataDir: cache.dataDir, key: cacheKey, generation },
        { filename, mimeType },
        Buffer.concat(chunks),
      );
    },
  };
}

async function passOn(
  response: Response,
  file: ChatFileSource,
  exchange: RunningExchange,
  cacheKey: string | undefined,
): Promise<void> {
  const { parsedUrl, res, abort } = exchange;
  const mimeType = readMimeType(response);
  const isInline = parsedUrl.searchParams.get("inline") === "1";
  if (response.status === 416) {
    await response.body?.cancel();
    const length = response.headers.get("content-range");
    res.writeHead(416, length === null ? {} : { "content-range": length }).end();
    return;
  }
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
  const collector = createCacheCollector(exchange, response.status, cacheKey);
  const source = NodeStream.Readable.from(readWhileComing(response.body, abort, collector?.record));
  await NodeStreamPromises.pipeline(source, res, { signal: abort.signal });
  await collector?.save(filename, mimeType);
}

/** Asks Teams or Slack for a file and passes it on as it comes in, or serves it from local cache. */
export async function serveChatFile(
  file: ChatFileSource | undefined,
  exchange: FileExchange,
): Promise<void> {
  const { store, parsedUrl, req, res, cache } = exchange;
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
    abort.abort();
  });
  const cacheKey =
    cache === undefined ? undefined : chatFileCacheKey(cache.itemId, cache.partId, isPreview, url);
  if (await tryServeFromCache(exchange, cacheKey)) return;
  await waitForFirstChatListing(file.containerId, abort.signal);
  const conversation = findUsableConversation(file.containerId, store);
  if (conversation === undefined || abort.signal.aborted) {
    sendJson(res, 503, { ok: false, error: "Not connected" });
    return;
  }
  const { driver } = conversation;
  const timer = setTimeout(() => abort.abort(), ANSWER_TIMEOUT_MS);
  try {
    const { range } = req.headers;
    const isWebPage = file.mimeType === "text/html";
    const request = { range, isWebPage, signal: abort.signal };
    const response = await driver.fetchFile(url, request);
    clearTimeout(timer);
    await passOn(response, file, { ...exchange, abort }, cacheKey);
  } catch (err) {
    clearTimeout(timer);
    noteChatProblem(driver.accountId, err);
    if (res.headersSent) res.destroy();
    else sendJson(res, 502, { ok: false, error: "The file could not be read" });
  }
}
