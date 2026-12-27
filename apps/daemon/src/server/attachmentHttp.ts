// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readMailAttachmentBytes } from "../adapters/mail/attachmentReader.ts";
import { isChatItem } from "../store/chatFiles.ts";
import type { KeptFilesSource } from "../store/keptFiles.ts";
import { readSentPart } from "./byteRange.ts";
import { findChatFile, serveChatFile } from "./chatFileHttp.ts";
import { buildFileHeaders, isPdfMimeType, isShownByWindow } from "./fileHeaders.ts";
import { sendJson } from "./httpHelpers.ts";

const PDF_START = "%PDF-";
const PDF_END = "%%EOF";
/** Readers accept a PDF header or trailer within 1 KB of the start or end of the file. */
const PDF_MARKER_WINDOW = 1024;

/** Whether the window may show a file itself: a picture, video or sound, or what really is a PDF. */
function canShowInline(mimeType: string, bytes: Buffer): boolean {
  if (isShownByWindow(mimeType)) return true;
  if (!isPdfMimeType(mimeType)) return false;
  const tailStart = Math.max(0, bytes.length - PDF_MARKER_WINDOW);
  return (
    bytes.subarray(0, PDF_MARKER_WINDOW).includes(PDF_START) &&
    bytes.subarray(tailStart).includes(PDF_END)
  );
}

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
      void serveChatFile(findChatFile(store, parsed), {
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
    const mimeLower = attachment.mimeType.toLowerCase();
    const isInline = parsedUrl.searchParams.get("inline") === "1";
    if (isInline && !canShowInline(mimeLower, attachment.bytes)) {
      sendJson(res, 415, { ok: false, error: "This file cannot be shown here" });
      return;
    }
    const { filename, bytes } = attachment;
    sendBytes(bytes, buildFileHeaders({ filename, mimeType: mimeLower, isInline }), { req, res });
  } catch {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "Attachment read failed" });
    }
  }
}
