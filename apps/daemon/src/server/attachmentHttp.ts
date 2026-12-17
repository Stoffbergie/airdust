// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readMailAttachmentBytes } from "../adapters/mail/attachmentReader.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { sendJson } from "./httpHelpers.ts";

/** Streams one header-authenticated mail attachment with non-executable headers. */
export function serveAttachmentHttpRequest(
  store: StoreDb,
  pathname: string,
  res: NodeHttp.ServerResponse,
): void {
  try {
    const parts = pathname.split("/").filter((s) => s.length > 0);
    if (parts.length !== 4 || parts[2] === undefined || parts[3] === undefined) {
      sendJson(res, 400, { ok: false, error: "Invalid attachment path" });
      return;
    }
    let itemId: string;
    let partId: string;
    try {
      itemId = decodeURIComponent(parts[2]);
      partId = decodeURIComponent(parts[3]);
    } catch {
      sendJson(res, 400, { ok: false, error: "Malformed attachment identifier" });
      return;
    }
    const attachment = readMailAttachmentBytes(store, itemId, partId);
    if (attachment === undefined) {
      sendJson(res, 404, { ok: false, error: "Attachment not available" });
      return;
    }
    const asciiFallback = attachment.filename.replace(/[^A-Za-z0-9._-]/g, "_") || "attachment";
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": String(attachment.bytes.length),
      "content-disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "x-airdust-filename": encodeURIComponent(attachment.filename),
      "cache-control": "no-store",
    });
    res.end(attachment.bytes);
  } catch {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "Attachment read failed" });
    }
  }
}
