// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { findChatDriver } from "../adapters/chatSyncCoordinator.ts";
import { readOwnEmojiPicture } from "../adapters/ownEmoji.ts";
import { readPersonPicture } from "../store/personPictures.ts";
import { serveAttachmentHttpRequest } from "./attachmentHttp.ts";
import { endChatFiles as endRunningChatFiles } from "./chatFileHttp.ts";
import { type NoteFileSource, serveNoteFileHttpRequest } from "./noteFileHttp.ts";
import { servePagePictureHttpRequest } from "./pagePreview.ts";
import { type PlaceMapSource, servePlaceMapHttpRequest } from "./placeMapHttp.ts";
import { serveSenderIconHttpRequest, writeIconResponse } from "./senderIconHttp.ts";

const runningEmoji = new Set<AbortController>();

/** Ends every chat file and emoji picture request that is still coming in. */
export function endChatFiles(): void {
  endRunningChatFiles();
  for (const abort of runningEmoji) abort.abort();
}

type FileRoute = (
  source: NoteFileSource & PlaceMapSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
  req: NodeHttp.IncomingMessage,
) => void;

function serveOwnEmojiHttpRequest(
  source: NoteFileSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
  req: NodeHttp.IncomingMessage,
): void {
  const { searchParams } = parsedUrl;
  const accountId = searchParams.get("accountId") ?? "";
  const abort = new AbortController();
  runningEmoji.add(abort);
  req.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });
  const emoji = { accountId, name: searchParams.get("name") ?? "" };
  const driver = findChatDriver(source.store, accountId);
  void readOwnEmojiPicture(source.store, emoji, driver, abort.signal)
    .then((picture) => {
      if (res.writableEnded) return;
      if (abort.signal.aborted) {
        res.destroy();
        return;
      }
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
    })
    .finally(() => {
      runningEmoji.delete(abort);
    });
}

/** Finds who serves a file or picture the window asks for. The caller checks who is asking. */
export function findFileRoute(pathname: string): FileRoute | undefined {
  if (pathname.startsWith("/api/attachments/")) {
    return (source, parsedUrl, res, req) => serveAttachmentHttpRequest(source, parsedUrl, res, req);
  }
  if (pathname.startsWith("/api/note-files/")) return serveNoteFileHttpRequest;
  if (pathname === "/api/sender-icon") {
    return (source, parsedUrl, res) => void serveSenderIconHttpRequest(source, parsedUrl, res);
  }
  if (pathname === "/api/person-picture") {
    return ({ store }, parsedUrl, res) => {
      const pictureId = parsedUrl.searchParams.get("id") ?? "";
      writeIconResponse(res, readPersonPicture(store.db, pictureId) ?? "none");
    };
  }
  if (pathname === "/api/place-map") {
    return (source, parsedUrl, res) => void servePlaceMapHttpRequest(source, parsedUrl, res);
  }
  if (pathname === "/api/page-picture") {
    return (source, parsedUrl, res) => void servePagePictureHttpRequest(source, parsedUrl, res);
  }
  if (pathname === "/api/own-emoji") return serveOwnEmojiHttpRequest;
  return undefined;
}
