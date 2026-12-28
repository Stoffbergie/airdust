// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import type * as NodeHttp from "node:http";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";

import { FILE_START_BYTES } from "@airdust/shared/fileTypes";

import { waitForFirstChatListing } from "../adapters/chatOpenedConversations.ts";
import {
  classifyChatProblem,
  didProviderAnswer,
  isFileRefusedError,
} from "../adapters/chatProblem.ts";
import { noteChatProblem } from "../adapters/chatReach.ts";
import { findUsableConversation } from "../adapters/chatReading.ts";
import {
  dropKeptFile,
  type KeptFilePlace,
  type KeptFilesSource,
  mayKeepFiles,
  openKeptFile,
  readKeptFile,
} from "../store/keptFiles.ts";
import { isWholeFile, readSentPart } from "./byteRange.ts";
import { createCollector, readStart, readWhileComing, readWithinLimit } from "./chatFileReading.ts";
import { type ChatFileSource, findChatFile, findType, nameFile } from "./chatFileSource.ts";
import { buildFileHeaders, canShowInline, isReadByWindow, isShownByWindow } from "./fileHeaders.ts";
import { sendJson } from "./httpHelpers.ts";

const ANSWER_TIMEOUT_MS = 20_000;
/** How long a document is taken as it was before it is asked for again. */
const UNCHANGED_FOR_MS = 10 * 60_000;
const SIZES = ["whole", "preview", "pdf"] as const;
const START_RANGE = `bytes=0-${String(FILE_START_BYTES - 1)}`;
const PASSED_ON_HEADERS = ["content-length", "content-range", "accept-ranges"];

const runningFiles = new Set<AbortController>();

/** Ends every file that is still coming in. */
export function endChatFiles(): void {
  for (const running of runningFiles) running.abort();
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

/** Whether only the first rows or lines of a text are asked for. */
function isOnlyStart({ searchParams }: URL): boolean {
  return searchParams.get("size") === "start";
}

/** Sends a file the window can only show as a whole, when it is what it says it is. */
async function sendReadFile(
  { res, abort }: RunningExchange,
  file: {
    readonly filename: string;
    readonly mimeType: string;
    readonly bytes: Buffer;
    readonly isCut?: boolean;
  },
): Promise<void> {
  const { mimeType, bytes } = file;
  if (!canShowInline(mimeType, bytes)) {
    sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
    return;
  }
  res.writeHead(200, {
    ...buildFileHeaders({ ...file, isInline: true }),
    "content-length": String(bytes.length),
  });
  await NodeStreamPromises.pipeline([bytes], res, { signal: abort.signal });
}

async function tryServeKept(
  file: ChatFileSource,
  exchange: RunningExchange,
  place: KeptFilePlace,
  keptSinceMs = 0,
): Promise<boolean> {
  const { parsedUrl, req, res, abort } = exchange;
  const kept = await openKeptFile(place);
  if (kept === undefined) return false;
  if (kept.keptAtMs < keptSinceMs) {
    await kept.handle.close().catch(() => undefined);
    return false;
  }
  const { handle, filename, sizeBytes, startsAt } = kept;
  const mimeType = findType(file, kept.mimeType);
  const isInline = parsedUrl.searchParams.get("inline") === "1";
  if (isReadWhole(file, parsedUrl)) {
    const maxBytes = isOnlyStart(parsedUrl) ? FILE_START_BYTES : undefined;
    const bytes = await readKeptFile(kept, maxBytes).catch(() => undefined);
    if (bytes === undefined) return false;
    const isCut = bytes.length < sizeBytes;
    await sendReadFile(exchange, { filename, mimeType, bytes, isCut }).catch(() => undefined);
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

async function sayPastEnd(response: Response, res: NodeHttp.ServerResponse): Promise<void> {
  await response.body?.cancel();
  const length = response.headers.get("content-range");
  res.writeHead(416, length === null ? {} : { "content-range": length }).end();
}

function isReadWhole({ mimeType }: ChatFileSource, parsedUrl: URL): boolean {
  return parsedUrl.searchParams.get("inline") === "1" && isReadByWindow(mimeType);
}

function chooseRange(file: ChatFileSource, { parsedUrl, req }: FileExchange): string | undefined {
  if (!isReadWhole(file, parsedUrl)) return req.headers.range;
  return isOnlyStart(parsedUrl) ? START_RANGE : undefined;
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

/** Reads the start of a file and no further. A file that ends before that is kept as a whole. */
async function readStartThenSend(
  response: Response,
  { name: filename, mimeType }: ChatFileSource,
  exchange: RunningExchange,
  place: KeptFilePlace,
): Promise<void> {
  const collector = createCollector(place);
  const { bytes, isEnd } = await readStart(response, collector, exchange.abort);
  const isWhole = isEnd && isWholeFile(response.status, response.headers.get("content-range"));
  await sendReadFile(exchange, { filename, mimeType, bytes, isCut: !isWhole });
  if (isWhole) await collector.save(filename, mimeType);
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
  if (!isReadWhole(file, exchange.parsedUrl)) return passOn(response, file, exchange, place);
  const send = isOnlyStart(exchange.parsedUrl) ? readStartThenSend : readThenSend;
  return send(response, file, exchange, place);
}

function startExchange(exchange: FileExchange): RunningExchange {
  const { res } = exchange;
  const abort = new AbortController();
  runningFiles.add(abort);
  res.on("close", () => {
    runningFiles.delete(abort);
    if (!res.writableFinished) abort.abort();
  });
  return { ...exchange, abort };
}

function toPlace(
  { source, itemId, partId }: FileExchange,
  { accountId, url = "" }: ChatFileSource,
): KeptFilePlace {
  return { source, owner: accountId, name: [itemId, partId, url].join("\0") };
}

/** Lets go of every copy of a file nobody may read any more, or of the one picture or PDF of it. */
async function dropCopies(
  isAccessGone: boolean,
  refused: ChatFileSource,
  exchange: FileExchange,
): Promise<void> {
  const files = SIZES.map((size) => findChatFile(exchange.source.store, exchange, size));
  const [whole] = files;
  const isAllGone = isAccessGone || whole?.url === refused.url;
  for (const file of isAllGone ? files : [refused]) {
    if (file !== undefined) await dropKeptFile(toPlace(exchange, file));
  }
}

/** Says whether a file was refused, is not given out here, or may be there the next time. */
function findFailureStatus(err: unknown): 403 | 404 | 502 {
  if (isFileRefusedError(err)) return 403;
  return classifyChatProblem(err) === "refused" ? 404 : 502;
}

/** Sends an older kept file when no answer came. A refusal is passed on, so the link opens. */
async function answerFailure(
  err: unknown,
  file: ChatFileSource,
  exchange: FileExchange,
  place: KeptFilePlace,
): Promise<void> {
  const { res } = exchange;
  const isRefused = isFileRefusedError(err);
  if (isRefused) await dropCopies(err.isAccessGone, file, exchange);
  if (res.headersSent || res.closed) {
    res.destroy();
    return;
  }
  if (!didProviderAnswer(err) && (await tryServeKept(file, startExchange(exchange), place))) return;
  sendJson(res, findFailureStatus(err), { ok: false, error: "The file could not be read" });
}

/** Asks Teams or Slack for a file and passes it on as it comes in, unless it is kept on this Mac. */
export async function serveChatFile(
  file: ChatFileSource | undefined,
  exchange: FileExchange,
): Promise<void> {
  const { source, res } = exchange;
  if (file?.url === undefined) {
    sendJson(res, 404, { ok: false, error: "This file cannot be read here" });
    return;
  }
  const { url } = file;
  const running = startExchange(exchange);
  const { abort } = running;
  const place = toPlace(exchange, file);
  const keptSinceMs = file.mayChange === true ? Date.now() - UNCHANGED_FOR_MS : 0;
  if (await tryServeKept(file, running, place, keptSinceMs)) return;
  await waitForFirstChatListing(file.containerId, abort.signal);
  const conversation = findUsableConversation(file.containerId, source.store);
  if (conversation === undefined || abort.signal.aborted) {
    if (await tryServeKept(file, running, place)) return;
    sendJson(res, 503, { ok: false, error: "Not connected" });
    return;
  }
  const { driver } = conversation;
  const timer = setTimeout(() => abort.abort(), ANSWER_TIMEOUT_MS);
  try {
    const range = chooseRange(file, exchange);
    const isWebPage = file.mimeType === "text/html";
    const request = { range, isWebPage, signal: abort.signal };
    const response = await driver.fetchFile(url, request);
    clearTimeout(timer);
    await sendAnswer(response, file, running, place);
  } catch (err) {
    clearTimeout(timer);
    noteChatProblem(driver.accountId, err);
    await answerFailure(err, file, exchange, place);
  }
}
