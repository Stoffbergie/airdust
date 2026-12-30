// @effect-diagnostics cryptoRandomUUID:off nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import type { NoteBlock, NoteBlockKind, NoteFile } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import { isNoteIncomplete } from "../../store/noteIndex.ts";
import { saveOwnNote } from "../../store/OwnNotes.ts";
import { queryNoteDocument } from "../../store/SnapshotExtrasQuery.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { NoteFilePlaces } from "./noteFilePlaces.ts";
import {
  ifReachable,
  readAppleNoteOriginalFile,
  readAppleNotePreview,
  readRasterPicture,
} from "./noteFiles.ts";
import { findNoteMediaIds } from "./noteStoreReader.ts";
import { saveOwnNoteFile } from "./ownNoteFiles.ts";

/** The originals of the files in a note, or nothing when Apple Notes cannot be asked now. */
type MediaIds = ReadonlyMap<string, string> | undefined;

const SAFE_EXTENSION_PATTERN = /^\.[a-z0-9]{1,10}$/i;

function withStoredExtension(name: string, extension: string): string {
  if (!SAFE_EXTENSION_PATTERN.test(extension)) return name;
  const lower = name.toLowerCase();
  const ext = extension.toLowerCase();
  if (lower.endsWith(ext) || (ext === ".jpeg" && lower.endsWith(".jpg"))) return name;
  return `${name}${extension}`;
}

function readOriginalFile(notesDbPath: string, mediaId: string | undefined) {
  return mediaId === undefined
    ? undefined
    : ifReachable(() => readAppleNoteOriginalFile(notesDbPath, mediaId));
}

/** Copies a file with every byte of the original, and what to show when that is not a picture. */
function copyFile(
  { notesDbPath, dataDir }: NoteFilePlaces,
  mediaIds: MediaIds,
  { kind, file }: { readonly kind: NoteBlockKind; readonly file: NoteFile },
): {
  readonly id: string | undefined;
  readonly name: string;
  readonly missing: ReadonlyArray<string>;
} {
  const mediaId = mediaIds?.get(file.id);
  const originalFile = readOriginalFile(notesDbPath, mediaId);
  const original = originalFile?.bytes;
  const isShown = original !== undefined && readRasterPicture(original) !== undefined;
  const preview =
    kind === "picture" && !isShown
      ? ifReachable(() => readAppleNotePreview(notesDbPath, file.id))
      : undefined;
  const bytes = original ?? preview?.bytes;
  if (bytes === undefined) return { id: undefined, name: file.name, missing: [file.name] };
  const id = saveOwnNoteFile(dataDir, bytes, original && preview?.bytes);
  const name = withStoredExtension(file.name, originalFile?.extension ?? "");
  const hasNoOriginal = mediaIds !== undefined && mediaId === undefined;
  const isWhole = original !== undefined || hasNoOriginal || preview?.isDrawing === true;
  return { id, name, missing: isWhole ? [] : [`${file.name} in full size`] };
}

/** A new note in Airdust, and what is not on this Mac in full and so not in it. */
interface NoteCopy {
  readonly id: string;
  readonly missingFiles: ReadonlyArray<string>;
}

/** Makes a note in Airdust with everything that is in an Apple note, which stays as it is. */
export function copyAppleNote(
  store: StoreDb,
  places: NoteFilePlaces,
  { noteId, nowMs }: { readonly noteId: string; readonly nowMs: number },
): NoteCopy {
  const note = queryNoteDocument(store.db, noteId);
  if (note === undefined || note.isMissing === true) {
    throw new KnownFailure("This note cannot be copied, because its text is not on this Mac.");
  }
  const id = `note-${NodeCrypto.randomUUID()}`;
  const missingFiles = isNoteIncomplete(store, noteId) ? ["parts that are still syncing"] : [];
  const fileIds = note.blocks.flatMap((block) => block.file?.id ?? []);
  const mediaIds = ifReachable(() => findNoteMediaIds(places.notesDbPath, fileIds));
  const blocks = note.blocks.map((block): NoteBlock => {
    const line = { ...block, id: NodeCrypto.randomUUID() };
    if (block.file === undefined) return line;
    const copy = copyFile(places, mediaIds, { kind: block.kind, file: block.file });
    missingFiles.push(...copy.missing);
    return {
      ...line,
      file: { ...block.file, id: copy.id ?? NodeCrypto.randomUUID(), name: copy.name },
    };
  });
  saveOwnNote(store, { id, baseRevision: 0, title: note.title, blocks }, nowMs);
  return { id, missingFiles };
}
