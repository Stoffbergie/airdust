// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readPersonPicture } from "../store/personPictures.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { serveAttachmentHttpRequest } from "./attachmentHttp.ts";
import { serveSenderIconHttpRequest, writeIconResponse } from "./senderIconHttp.ts";

/** Finds who serves a file or picture the window asks for. The caller checks who is asking. */
export function findFileRoute(
  pathname: string,
): ((store: StoreDb, parsedUrl: URL, res: NodeHttp.ServerResponse) => void) | undefined {
  if (pathname.startsWith("/api/attachments/")) return serveAttachmentHttpRequest;
  if (pathname === "/api/sender-icon") {
    return (_store, parsedUrl, res) => void serveSenderIconHttpRequest(parsedUrl, res);
  }
  if (pathname === "/api/person-picture") {
    return (store, parsedUrl, res) => {
      const pictureId = parsedUrl.searchParams.get("id") ?? "";
      writeIconResponse(res, readPersonPicture(store.db, pictureId) ?? null);
    };
  }
  return undefined;
}
