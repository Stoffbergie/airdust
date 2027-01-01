// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { sniffRasterImage } from "../files/rasterImage.ts";
import { findNoteMediaIds } from "./noteStoreReader.ts";

const SAFE_ID_PATTERN = /^[\w-]+$/;
const PREVIEW_SIZE_PATTERN = /-(\d+)x(\d+)-/;

/** A picture that a window can show. */
export interface NotePicture {
  readonly bytes: Buffer;
  readonly mimeType: string;
}

/** Does something with a file, or nothing when Apple Notes or the file itself is out of reach. */
export function ifReachable<T>(use: () => T): T | undefined {
  try {
    return use();
  } catch {
    return undefined;
  }
}

function listNames(folder: string): Array<string> {
  try {
    return NodeFS.readdirSync(folder);
  } catch {
    return [];
  }
}

/**
 * Lists the files at a path that is a file itself, or a folder with one folder per version. A link
 * to somewhere else is never followed, and the files macOS adds to a folder are not of the note.
 */
function listFiles(path: string): Array<string> {
  const stats = NodeFS.lstatSync(path, { throwIfNoEntry: false });
  if (stats?.isFile() === true) return [path];
  if (stats?.isDirectory() !== true) return [];
  return listNames(path)
    .filter((name) => name !== ".DS_Store" && !name.startsWith("._"))
    .flatMap((name) => listFiles(NodePath.join(path, name)));
}

function pickNewest(paths: ReadonlyArray<string>): string | undefined {
  const timeOf = (path: string) => NodeFS.lstatSync(path).mtimeMs;
  return paths.toSorted((a, b) => timeOf(b) - timeOf(a))[0];
}

/** Takes the content of a file as a picture, when it is one that a window can show. */
export function readRasterPicture(bytes: Buffer): NotePicture | undefined {
  const mimeType = sniffRasterImage(bytes);
  return mimeType === null ? undefined : { bytes, mimeType };
}

function readPicture(path: string | undefined): NotePicture | undefined {
  return path === undefined ? undefined : readRasterPicture(NodeFS.readFileSync(path));
}

function listAccountFolders(notesDbPath: string): Array<string> {
  const accountsFolder = NodePath.join(NodePath.dirname(notesDbPath), "Accounts");
  return listNames(accountsFolder)
    .map((name) => NodePath.join(accountsFolder, name))
    .filter((path) => NodeFS.lstatSync(path).isDirectory());
}

/** A picture that Apple Notes made itself. Of a drawing it is all there is. */
export interface NotePreview extends NotePicture {
  readonly isDrawing: boolean;
}

/** Finds the drawing or the largest preview that Apple Notes keeps next to the original. */
export function readAppleNotePreview(
  notesDbPath: string,
  attachmentId: string,
): NotePreview | undefined {
  if (!SAFE_ID_PATTERN.test(attachmentId)) return undefined;
  const accountFolders = listAccountFolders(notesDbPath);
  const drawings = accountFolders.flatMap((folder) => {
    const drawingsFolder = NodePath.join(folder, "FallbackImages");
    return ["", ".png", ".jpg", ".jpeg"].flatMap((ending) =>
      listFiles(NodePath.join(drawingsFolder, `${attachmentId}${ending}`)),
    );
  });
  const drawing = readPicture(pickNewest(drawings));
  if (drawing !== undefined) return { ...drawing, isDrawing: true };
  const sizeOf = (name: string) => {
    const [, width = "0", height = "0"] = PREVIEW_SIZE_PATTERN.exec(name) ?? [];
    return Number(width) * Number(height);
  };
  const largest = accountFolders
    .flatMap((folder) => {
      const previews = NodePath.join(folder, "Previews");
      return listNames(previews)
        .filter((name) => name.startsWith(`${attachmentId}-`))
        .map((name) => ({ size: sizeOf(name), path: NodePath.join(previews, name) }));
    })
    .toSorted((a, b) => b.size - a.size)[0];
  if (largest === undefined) return undefined;
  const preview = readPicture(pickNewest(listFiles(largest.path)));
  return preview === undefined ? undefined : { ...preview, isDrawing: false };
}

/** Reads the original that Apple Notes keeps in a folder of its own, as it was put in the note. */
/** Reads the original file and its extension from Apple Notes Media storage. */
export function readAppleNoteOriginalFile(
  notesDbPath: string,
  mediaId: string,
): { readonly bytes: Buffer; readonly extension: string } | undefined {
  if (!SAFE_ID_PATTERN.test(mediaId)) return undefined;
  const files = listAccountFolders(notesDbPath).flatMap((folder) =>
    listFiles(NodePath.join(folder, "Media", mediaId)),
  );
  const original = pickNewest(files);
  if (original === undefined) return undefined;
  return { bytes: NodeFS.readFileSync(original), extension: NodePath.extname(original) };
}

function readAppleNoteOriginal(notesDbPath: string, mediaId: string): Buffer | undefined {
  return readAppleNoteOriginalFile(notesDbPath, mediaId)?.bytes;
}

/**
 * Reads a picture inside an Apple note. One that a window cannot show, such as a HEIC photo, or
 * that cannot be read now, is replaced by the preview Apple Notes made of it.
 */
export function readAppleNotePicture(
  notesDbPath: string,
  attachmentId: string,
): NotePicture | undefined {
  const original = ifReachable(() => {
    const mediaId = findNoteMediaIds(notesDbPath, [attachmentId]).get(attachmentId);
    return mediaId === undefined ? undefined : readAppleNoteOriginal(notesDbPath, mediaId);
  });
  const picture = original === undefined ? undefined : readRasterPicture(original);
  return picture ?? readAppleNotePreview(notesDbPath, attachmentId);
}
