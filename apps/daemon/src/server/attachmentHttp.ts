// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readMailAttachmentBytes } from "../adapters/mail/attachmentReader.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { sendJson } from "./httpHelpers.ts";

const SAFE_INLINE_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
]);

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

/** Streams one header-authenticated mail attachment with non-executable headers. */
export function serveAttachmentHttpRequest(
  store: StoreDb,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
): void {
  try {
    const parsed = parseAttachmentRoute(parsedUrl.pathname);
    if ("error" in parsed) {
      sendJson(res, 400, { ok: false, error: parsed.error });
      return;
    }
    const attachment = readMailAttachmentBytes(store, parsed.itemId, parsed.partId);
    if (attachment === undefined) {
      sendJson(res, 404, { ok: false, error: "Attachment not available" });
      return;
    }
    const mimeLower = attachment.mimeType.toLowerCase();
    const serveInline =
      parsedUrl.searchParams.get("inline") === "1" && SAFE_INLINE_IMAGE_MIME.has(mimeLower);
    const asciiFallback = attachment.filename.replace(/[^A-Za-z0-9._-]/g, "_") || "attachment";
    res.writeHead(200, {
      "content-type": serveInline ? mimeLower : "application/octet-stream",
      "content-length": String(attachment.bytes.length),
      "content-disposition": serveInline
        ? `inline; filename="${asciiFallback}"`
        : `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "x-airdust-filename": encodeURIComponent(attachment.filename),
      "cache-control": serveInline ? "private, max-age=300" : "no-store",
    });
    res.end(attachment.bytes);
  } catch {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "Attachment read failed" });
    }
  }
}
