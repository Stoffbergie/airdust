// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readMailAttachmentBytes } from "../adapters/mail/attachmentReader.ts";
import { isChatItem } from "../store/chatFiles.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { findChatFile, serveChatFile } from "./chatFileHttp.ts";
import { buildFileHeaders } from "./fileHeaders.ts";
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

/** Sends one attachment of a mail or a chat message with non-executable headers. */
export function serveAttachmentHttpRequest(
  source: { readonly store: StoreDb; readonly dataDir?: string | undefined },
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
  req: NodeHttp.IncomingMessage,
): void {
  const { store, dataDir } = source;
  try {
    const parsed = parseAttachmentRoute(parsedUrl.pathname);
    if ("error" in parsed) {
      sendJson(res, 400, { ok: false, error: parsed.error });
      return;
    }
    if (isChatItem(store.db, parsed.itemId)) {
      void serveChatFile(findChatFile(store, parsed), {
        store,
        parsedUrl,
        req,
        res,
        cache: dataDir === undefined ? undefined : { store, dataDir, ...parsed },
      });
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
    res.writeHead(200, {
      ...buildFileHeaders({
        filename: attachment.filename,
        mimeType: mimeLower,
        isInline: serveInline,
      }),
      "content-length": String(attachment.bytes.length),
    });
    res.end(attachment.bytes);
  } catch {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: "Attachment read failed" });
    }
  }
}
