// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readFileType } from "@airdust/shared/fileTypes";

import { readMailAttachmentBytes } from "../adapters/mail/attachmentReader.ts";
import { isChatItem } from "../store/chatFiles.ts";
import type { KeptFilesSource } from "../store/keptFiles.ts";
import { readSentPart } from "./byteRange.ts";
import { serveChatFile } from "./chatFileHttp.ts";
import { type ChatFileSize, findChatFile } from "./chatFileSource.ts";
import { buildFileHeaders, canShowInline } from "./fileHeaders.ts";
import { sendJson } from "./httpHelpers.ts";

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

/** Sends one attachment of a mail or a chat message with non-executable headers. */
export function serveAttachmentHttpRequest(
  source: KeptFilesSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
  req: NodeHttp.IncomingMessage,
): void {
  const { store } = source;
  try {
    const parsed = parseAttachmentRoute(parsedUrl.pathname);
    if ("error" in parsed) {
      sendJson(res, 400, { ok: false, error: parsed.error });
      return;
    }
    if (isChatItem(store.db, parsed.itemId)) {
      void serveChatFile(findChatFile(store, parsed, readSize(parsedUrl)), {
        source,
        ...parsed,
        parsedUrl,
        req,
        res,
      });
      return;
    }
    const attachment = readMailAttachmentBytes(store, parsed.itemId, parsed.partId);
    if (attachment === undefined) {
      sendJson(res, 404, { ok: false, error: "Attachment not available" });
      return;
    }
    const { filename, sentName, bytes } = attachment;
    const mimeType = readFileType({ name: sentName, mimeType: attachment.mimeType });
    const isInline = parsedUrl.searchParams.get("inline") === "1";
    if (isInline && !canShowInline(mimeType, bytes)) {
      sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
      return;
    }
    sendBytes(bytes, buildFileHeaders({ filename, mimeType, isInline, bytes }), { req, res });
  } catch {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "Attachment read failed" });
    }
  }
}
