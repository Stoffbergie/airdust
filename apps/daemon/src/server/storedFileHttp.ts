// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readPersonPicture } from "../store/personPictures.ts";
import { serveAttachmentHttpRequest } from "./attachmentHttp.ts";
import { type NoteFileSource, serveNoteFileHttpRequest } from "./noteFileHttp.ts";
import { serveSenderIconHttpRequest, writeIconResponse } from "./senderIconHttp.ts";

type FileRoute = (source: NoteFileSource, parsedUrl: URL, res: NodeHttp.ServerResponse) => void;

/** Finds who serves a file or picture the window asks for. The caller checks who is asking. */
export function findFileRoute(pathname: string): FileRoute | undefined {
  if (pathname.startsWith("/api/attachments/")) {
    return ({ store }, parsedUrl, res) => serveAttachmentHttpRequest(store, parsedUrl, res);
  }
  if (pathname.startsWith("/api/note-files/")) return serveNoteFileHttpRequest;
  if (pathname === "/api/sender-icon") {
    return (_source, parsedUrl, res) => void serveSenderIconHttpRequest(parsedUrl, res);
  }
  if (pathname === "/api/person-picture") {
    return ({ store }, parsedUrl, res) => {
      const pictureId = parsedUrl.searchParams.get("id") ?? "";
      writeIconResponse(res, readPersonPicture(store.db, pictureId) ?? null);
    };
  }
  return undefined;
}
