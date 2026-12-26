// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { localFixturePaths } from "../adapters/devFixtures/fixtureBuilder.ts";
import { type NotePicture, readAppleNotePicture } from "../adapters/notes/noteFiles.ts";
import { DEFAULT_NOTES_DB } from "../adapters/notes/noteStoreReader.ts";
import { queryNoteDocument } from "../store/SnapshotExtrasQuery.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { sendJson } from "./httpHelpers.ts";

/** Where the files in notes are looked up. */
export interface NoteFileSource {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
}

function readNotePicture(
  { store, dataDir, mode }: NoteFileSource,
  noteId: string,
  fileId: string,
): NotePicture | undefined {
  const isInNote = queryNoteDocument(store.db, noteId)?.blocks.some(
    (block) => block.kind === "picture" && block.file?.id === fileId,
  );
  if (isInNote !== true) return undefined;
  const notesDbPath =
    mode === "local-fixtures" ? localFixturePaths(dataDir).notesDbPath : DEFAULT_NOTES_DB;
  return readAppleNotePicture(notesDbPath, fileId);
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
