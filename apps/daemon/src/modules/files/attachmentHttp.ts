// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readFileType } from "@airdust/shared/files/fileTypes";

import { sendJson } from "../../server/httpHelpers.ts";
import { getMailReader } from "../appModules.ts";
import { findOlderFiles } from "../chat/messages/chatOlderFiles.ts";
import { isChatItem } from "../chat/store/messages/chatFiles.ts";
import { FILE_ID_RE, readOutgoingFile, readOutgoingId } from "../outbox/outgoingFiles.ts";
import { readSentPart } from "./byteRange.ts";
import { serveChatFile } from "./chatFileHttp.ts";
import { type ChatFileSize, type ChatFileSource, findChatFile } from "./chatFileSource.ts";
import { buildFileHeaders, canShowInline } from "./fileHeaders.ts";
import { sniffRasterImage } from "./rasterImage.ts";
import type { KeptFilesSource } from "./store/keptFiles.ts";

/** Stands for the message a file is on, while that was not sent yet. */
const UNSENT_ITEM_ID = "unsent";

function parseAttachmentRoute(
  pathname: string,
): { readonly itemId: string; readonly partId: string } | { readonly error: string } {
  const parts = pathname.split("/").filter((s) => s.length > 0);
  if (parts.length !== 4 || parts[2] === undefined || parts[3] === undefined) {
    return { error: "Invalid attachment path" };
  }
  try {
    return { itemId: decodeURIComponent(parts[2]), partId: decodeURIComponent(parts[3]) };
  } catch {
    return { error: "Malformed attachment identifier" };
  }
}

function sendBytes(
  bytes: Buffer,
  headers: Record<string, string>,
  { req, res }: { readonly req: NodeHttp.IncomingMessage; readonly res: NodeHttp.ServerResponse },
): void {
  const part = readSentPart(req.headers.range, bytes.length);
  if (part === "invalid") {
    res.writeHead(416, { "content-range": `bytes */${String(bytes.length)}` }).end();
    return;
  }
  res.writeHead(part.status, { ...headers, ...part.headers });
  res.end(bytes.subarray(part.start, part.end + 1));
}

function readSize({ searchParams }: URL): ChatFileSize {
  const size = searchParams.get("size");
  return size === "preview" || size === "pdf" ? size : "whole";
}

interface FileExchange {
  readonly parsedUrl: URL;
  readonly req: NodeHttp.IncomingMessage;
  readonly res: NodeHttp.ServerResponse;
}

/**
 * Finds the file of a chat message. The small picture of one that was stored before Airdust kept
 * where files are is looked up first.
 */
async function findChatFileToServe(
  { store }: KeptFilesSource,
  part: { readonly itemId: string; readonly partId: string },
  { parsedUrl, res }: FileExchange,
): Promise<ChatFileSource | undefined> {
  const size = readSize(parsedUrl);
  const file = findChatFile(store, part, size);
  if (file === undefined || file.url !== undefined || size !== "preview") return file;
  const message = { containerId: file.containerId, messageId: part.itemId };
  await findOlderFiles(store, message, () => !res.closed).catch(() => undefined);
  return findChatFile(store, part, size);
}

interface FileThatWasRead {
  readonly filename: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
}

function sayReadFailed(res: NodeHttp.ServerResponse): void {
  if (!res.headersSent) sendJson(res, 500, { ok: false, error: "Attachment read failed" });
}

/** Sends a file, unless it is not there or the window asks to show what it cannot. */
function sendFile(file: FileThatWasRead | undefined, exchange: FileExchange): void {
  if (file === undefined) {
    sendJson(exchange.res, 404, { ok: false, error: "Attachment not available" });
    return;
  }
  const { filename, mimeType, bytes } = file;
  const isInline = exchange.parsedUrl.searchParams.get("inline") === "1";
  if (isInline && !canShowInline(mimeType, bytes)) {
    sendJson(exchange.res, 415, { ok: false, error: "This file cannot be shown here" });
    return;
  }
  sendBytes(bytes, buildFileHeaders({ filename, mimeType, isInline, bytes }), exchange);
}

/** Tells what kind of video these bytes are, by how the files of phones and browsers begin. */
function sniffVideo(bytes: Buffer): string | undefined {
  if (bytes.toString("latin1", 4, 8) === "ftyp") return "video/mp4";
  return bytes.toString("hex", 0, 4) === "1a45dfa3" ? "video/webm" : undefined;
}

/** Reads a picture or video of a message that was not sent yet. */
function readUnsentFile(dataDir: string, id: string): FileThatWasRead | undefined {
  const bytes = FILE_ID_RE.test(id) ? readOutgoingFile(dataDir, id) : undefined;
  const mimeType = bytes && (sniffRasterImage(bytes) ?? sniffVideo(bytes));
  return bytes && mimeType ? { filename: "file", mimeType, bytes } : undefined;
}

/** Sends a file of a chat message, from this Mac while it is on its way out. */
async function serveChatPart(
  source: KeptFilesSource,
  part: { readonly itemId: string; readonly partId: string },
  exchange: FileExchange,
): Promise<void> {
  const file = await findChatFileToServe(source, part, exchange);
  const outgoingId = readOutgoingId(file?.url);
  if (file === undefined || outgoingId === undefined) {
    await serveChatFile(file, { source, ...part, ...exchange });
    return;
  }
  const bytes = readOutgoingFile(source.dataDir, outgoingId);
  sendFile(bytes && { filename: file.name, mimeType: file.mimeType, bytes }, exchange);
}

/** Sends one attachment of a mail or a chat message with non-executable headers. */
export function serveAttachmentHttpRequest(
  source: KeptFilesSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
  req: NodeHttp.IncomingMessage,
): void {
  const { store } = source;
  const exchange = { parsedUrl, req, res };
  try {
    const parsed = parseAttachmentRoute(parsedUrl.pathname);
    if ("error" in parsed) {
      sendJson(res, 400, { ok: false, error: parsed.error });
      return;
    }
    if (parsed.itemId === UNSENT_ITEM_ID) {
      sendFile(readUnsentFile(source.dataDir, parsed.partId), exchange);
      return;
    }
    if (isChatItem(store.db, parsed.itemId)) {
      serveChatPart(source, parsed, exchange).catch(() => sayReadFailed(res));
      return;
    }
    const attachment = getMailReader().messages.readAttachment(store, parsed.itemId, parsed.partId);
    if (attachment === undefined) {
      sendFile(undefined, exchange);
      return;
    }
    const { filename, sentName, bytes } = attachment;
    const mimeType = readFileType({ name: sentName, mimeType: attachment.mimeType });
    sendFile({ filename, mimeType, bytes }, exchange);
  } catch {
    sayReadFailed(res);
  }
}
