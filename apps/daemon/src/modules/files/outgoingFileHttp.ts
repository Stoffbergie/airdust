// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { toFailureAnswer } from "@airdust/shared/app/knownFailure";

import { readRequestBytes, sendJson } from "../../server/httpHelpers.ts";
import { MAX_ATTACHMENT_BYTES, saveOutgoingFile } from "../outbox/outgoingFiles.ts";

/** Receives one picked file as a raw request body and answers with its reference. */
export async function receiveOutgoingFile(
  dataDir: string,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
  parsedUrl: URL,
): Promise<void> {
  try {
    const bytes = await readRequestBytes(req, MAX_ATTACHMENT_BYTES);
    if (bytes === undefined) {
      sendJson(res, 413, {
        ok: false,
        error: "Attachments can be 20 MB together at most",
        isKnown: true,
      });
      return;
    }
    const name = parsedUrl.searchParams.get("name") ?? "";
    const file = saveOutgoingFile(dataDir, {
      name,
      mimeType: String(req.headers["content-type"] ?? ""),
      bytes,
    });
    sendJson(res, 200, { ok: true, result: file });
  } catch (error) {
    sendJson(res, 500, toFailureAnswer(error, "Could not save the file"));
  }
}
