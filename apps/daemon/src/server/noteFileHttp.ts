// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { findNoteFilePlaces } from "../adapters/notes/noteFilePlaces.ts";
import {
  ifReachable,
  type NotePicture,
  readAppleNoteOriginalFile,
  readAppleNotePicture,
  readAppleNotePreview,
  readRasterPicture,
} from "../adapters/notes/noteFiles.ts";
import { findNoteMediaIds } from "../adapters/notes/noteStoreReader.ts";
import { readOwnNoteFile, saveOwnNoteFile } from "../adapters/notes/ownNoteFiles.ts";
import { isFileInOwnNotes } from "../store/OwnNotes.ts";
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
  const ownFile = readOwnNoteFile(source.dataDir, fileId, "shown");
  if (ownFile !== undefined) return readRasterPicture(ownFile);
  const note = queryNoteDocument(source.store.db, noteId);
  if (note === undefined || note.revision !== undefined) return undefined;
  const isInNote = note.blocks.some(
    (block) => block.kind === "picture" && block.file?.id === fileId,
  );
  if (!isInNote) return undefined;
  return readAppleNotePicture(findNoteFilePlaces(source).notesDbPath, fileId);
}

/**
 * Reads a file in a note as it was put there. Of a drawing there is only a picture. A picture that
 * was just added is in no note until this one is saved.
 */
const SAFE_EXTENSION_PATTERN = /^\.[a-z0-9]{1,10}$/i;

function readNoteOriginal(
  source: NoteFileSource,
  noteId: string,
  fileId: string,
): { readonly bytes: Buffer; readonly extension: string } | undefined {
  const note = queryNoteDocument(source.store.db, noteId);
  if (note === undefined) return undefined;
  const isInNote = note.blocks.some((block) => block.file?.id === fileId);
  if (!isInNote && isFileInOwnNotes(source.store.db, fileId)) return undefined;
  if (note.revision !== undefined) {
    const ownFile = readOwnNoteFile(source.dataDir, fileId, "original");
    return ownFile === undefined ? undefined : { bytes: ownFile, extension: "" };
  }
  if (!isInNote) return undefined;
  const { notesDbPath } = findNoteFilePlaces(source);
  const original = ifReachable(() => {
    const mediaId = findNoteMediaIds(notesDbPath, [fileId]).get(fileId);
    return mediaId === undefined ? undefined : readAppleNoteOriginalFile(notesDbPath, mediaId);
  });
  if (original !== undefined) return original;
  const preview = readAppleNotePreview(notesDbPath, fileId);
  return preview?.isDrawing === true ? { bytes: preview.bytes, extension: "" } : undefined;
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
      sendJson(res, 413, { ok: false, error: "A picture can be 20 MB at most.", isKnown: true });
      return;
    }
    if (readRasterPicture(bytes) === undefined) {
      sendJson(res, 415, {
        ok: false,
        error: "Only PNG, JPEG, GIF and WebP pictures can be added.",
        isKnown: true,
      });
      return;
    }
    const name = parsedUrl.searchParams.get("name")?.trim() || "Picture";
    sendJson(res, 200, { ok: true, result: { id: saveOwnNoteFile(dataDir, bytes), name } });
  } catch {
    sendJson(res, 500, { ok: false, error: "The picture could not be saved." });
  }
}

function sendNoteFile(
  res: NodeHttp.ServerResponse,
  bytes: Buffer,
  headers: NodeHttp.OutgoingHttpHeaders,
): void {
  res.writeHead(200, {
    ...headers,
    "content-length": String(bytes.length),
    "content-security-policy": "default-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(bytes);
}

/** Serves a picture in a note the window may read, or with `original` any file in it to save. */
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
    if (parsedUrl.searchParams.has("original")) {
      const original = readNoteOriginal(source, noteId, fileId);
      if (original === undefined) sendJson(res, 404, { ok: false, error: "File not available" });
      else {
        const suffix = SAFE_EXTENSION_PATTERN.test(original.extension) ? original.extension : "";
        const disposition = suffix === "" ? "attachment" : `attachment; filename="file${suffix}"`;
        sendNoteFile(res, original.bytes, {
          "content-type": readRasterPicture(original.bytes)?.mimeType ?? "application/octet-stream",
          "content-disposition": disposition,
        });
      }
      return;
    }
    const picture = readNotePicture(source, noteId, fileId);
    if (picture === undefined) {
      sendJson(res, 404, { ok: false, error: "Picture not available" });
      return;
    }
    sendNoteFile(res, picture.bytes, { "content-type": picture.mimeType });
  } catch {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: "Picture read failed" });
  }
}
