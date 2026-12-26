// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { findNoteFilePlaces } from "../adapters/notes/noteFilePlaces.ts";
import {
  type NotePicture,
  readAppleNotePicture,
  readRasterPicture,
} from "../adapters/notes/noteFiles.ts";
import { readOwnNoteFile, saveOwnNoteFile } from "../adapters/notes/ownNoteFiles.ts";
import { queryNoteDocument } from "../store/SnapshotExtrasQuery.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readRequestBytes, sendJson } from "./httpHelpers.ts";

const MAX_PICTURE_BYTES = 20 * 1024 * 1024;

/** Where the files in notes are looked up. */
export interface NoteFileSource {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
}

/** Finds a picture in a note. One that was just added to a note is there before the note is saved. */
function readNotePicture(
  source: NoteFileSource,
  noteId: string,
  fileId: string,
): NotePicture | undefined {
  const ownFile = readOwnNoteFile(source.dataDir, fileId);
  if (ownFile !== undefined) return readRasterPicture(ownFile);
  const isInNote = queryNoteDocument(source.store.db, noteId)?.blocks.some(
    (block) => block.kind === "picture" && block.file?.id === fileId,
  );
  if (isInNote !== true) return undefined;
  return readAppleNotePicture(findNoteFilePlaces(source).notesDbPath, fileId);
}

/** Keeps a picture for a note made in Airdust and answers with its reference. */
export async function receiveNotePicture(
  dataDir: string,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
  parsedUrl: URL,
): Promise<void> {
  try {
    const bytes = await readRequestBytes(req, MAX_PICTURE_BYTES);
    if (bytes === undefined) {
      sendJson(res, 413, { ok: false, error: "A picture can be 20 MB at most." });
      return;
    }
    if (readRasterPicture(bytes) === undefined) {
      sendJson(res, 415, {
        ok: false,
        error: "Only PNG, JPEG, GIF and WebP pictures can be added.",
      });
      return;
    }
    const name = parsedUrl.searchParams.get("name")?.trim() || "Picture";
    sendJson(res, 200, { ok: true, result: { id: saveOwnNoteFile(dataDir, bytes), name } });
  } catch {
    sendJson(res, 500, { ok: false, error: "The picture could not be saved." });
  }
}

/** Serves a picture in a note the window may read. */
export function serveNoteFileHttpRequest(
  source: NoteFileSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
): void {
  try {
    const [noteId = "", fileId = ""] = parsedUrl.pathname
      .slice("/api/note-files/".length)
      .split("/")
      .map(decodeURIComponent);
    const picture = readNotePicture(source, noteId, fileId);
    if (picture === undefined) {
      sendJson(res, 404, { ok: false, error: "Picture not available" });
      return;
    }
    res.writeHead(200, {
      "content-type": picture.mimeType,
      "content-length": String(picture.bytes.length),
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    res.end(picture.bytes);
  } catch {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: "Picture read failed" });
  }
}
