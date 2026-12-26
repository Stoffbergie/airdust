// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { readOwnEmojiPicture } from "../adapters/ownEmoji.ts";
import { readPersonPicture } from "../store/personPictures.ts";
import { serveAttachmentHttpRequest } from "./attachmentHttp.ts";
import { type NoteFileSource, serveNoteFileHttpRequest } from "./noteFileHttp.ts";
import { serveSenderIconHttpRequest, writeIconResponse } from "./senderIconHttp.ts";

export { endChatFiles } from "./chatFileHttp.ts";

type FileRoute = (
  source: NoteFileSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
  req: NodeHttp.IncomingMessage,
) => void;

/** Finds who serves a file or picture the window asks for. The caller checks who is asking. */
export function findFileRoute(pathname: string): FileRoute | undefined {
  if (pathname.startsWith("/api/attachments/")) {
    return (source, parsedUrl, res, req) => serveAttachmentHttpRequest(source, parsedUrl, res, req);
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
  if (pathname === "/api/own-emoji") {
    return ({ store }, { searchParams }, res) => {
      const accountId = searchParams.get("accountId") ?? "";
      void readOwnEmojiPicture(store, accountId, searchParams.get("name") ?? "")
        .then((picture) => {
          if (picture === undefined) {
            res.writeHead(404, { "cache-control": "no-store" }).end();
            return;
          }
          res
            .writeHead(200, {
              "content-type": picture.contentType,
              "content-length": String(picture.bytes.length),
              "cache-control": "no-store",
            })
            .end(picture.bytes);
        })
        .catch(() => {
          if (!res.writableEnded) res.writeHead(500, { "cache-control": "no-store" }).end();
        });
    };
  }
  return undefined;
}
