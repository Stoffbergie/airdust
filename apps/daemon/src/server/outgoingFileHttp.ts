// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { MAX_ATTACHMENT_BYTES, saveOutgoingFile } from "../outbox/outgoingFiles.ts";
import { sendJson } from "./httpHelpers.ts";

/** Receives one picked file as a raw request body and answers with its reference. */
export async function receiveOutgoingFile(
  dataDir: string,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
  parsedUrl: URL,
): Promise<void> {
  const chunks: Array<Buffer> = [];
  let totalBytes = 0;
  try {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      totalBytes += chunk.length;
      if (totalBytes <= MAX_ATTACHMENT_BYTES) chunks.push(chunk);
    }
    if (totalBytes > MAX_ATTACHMENT_BYTES) {
      sendJson(res, 413, { ok: false, error: "Attachments can be 20 MB together at most" });
      return;
    }
    const file = saveOutgoingFile(dataDir, {
      name: parsedUrl.searchParams.get("name") ?? "",
      mimeType: String(req.headers["content-type"] ?? ""),
      bytes: Buffer.concat(chunks),
    });
    sendJson(res, 200, { ok: true, result: file });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the file";
    sendJson(res, 500, { ok: false, error: message });
  }
}
