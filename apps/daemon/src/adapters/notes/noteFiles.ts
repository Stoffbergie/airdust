// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { sniffRasterImage } from "../rasterImage.ts";
import { findNoteMediaId } from "./noteStoreReader.ts";

const SAFE_ID_PATTERN = /^[\w-]+$/;
const PREVIEW_SIZE_PATTERN = /-(\d+)x(\d+)-/;

/** A picture that a window can show. */
export interface NotePicture {
  readonly bytes: Buffer;
  readonly mimeType: string;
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
 * to somewhere else is never followed.
 */
function listFiles(path: string): Array<string> {
  const stats = NodeFS.lstatSync(path, { throwIfNoEntry: false });
  if (stats?.isFile() === true) return [path];
  if (stats?.isDirectory() !== true) return [];
  return listNames(path).flatMap((name) => listFiles(NodePath.join(path, name)));
}

function pickNewest(paths: ReadonlyArray<string>): string | undefined {
  const timeOf = (path: string) => NodeFS.lstatSync(path).mtimeMs;
  return paths.toSorted((a, b) => timeOf(b) - timeOf(a))[0];
}

function readPicture(path: string | undefined): NotePicture | undefined {
  if (path === undefined) return undefined;
  const bytes = NodeFS.readFileSync(path);
  const mimeType = sniffRasterImage(bytes);
  return mimeType === null ? undefined : { bytes, mimeType };
}

/** Finds the drawing or the largest preview that Apple Notes keeps next to the original. */
function readPreview(
  accountFolders: ReadonlyArray<string>,
  attachmentId: string,
): NotePicture | undefined {
  const drawings = accountFolders.flatMap((folder) => {
    const drawingsFolder = NodePath.join(folder, "FallbackImages");
    return ["", ".png", ".jpg", ".jpeg"].flatMap((ending) =>
      listFiles(NodePath.join(drawingsFolder, `${attachmentId}${ending}`)),
    );
  });
  const drawing = readPicture(pickNewest(drawings));
  if (drawing !== undefined) return drawing;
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
  return largest === undefined ? undefined : readPicture(pickNewest(listFiles(largest.path)));
}

function listOriginals(
  notesDbPath: string,
  accountFolders: ReadonlyArray<string>,
  attachmentId: string,
): Array<string> {
  const mediaId = findNoteMediaId(notesDbPath, attachmentId);
  if (mediaId === undefined || !SAFE_ID_PATTERN.test(mediaId)) return [];
  return accountFolders.flatMap((folder) => listFiles(NodePath.join(folder, "Media", mediaId)));
}

/**
 * Reads a picture inside an Apple note. One that a window cannot show, such as a HEIC photo, is
 * replaced by the preview Apple Notes made of it.
 */
export function readAppleNotePicture(
  notesDbPath: string,
  attachmentId: string,
): NotePicture | undefined {
  if (!SAFE_ID_PATTERN.test(attachmentId)) return undefined;
  const accountsFolder = NodePath.join(NodePath.dirname(notesDbPath), "Accounts");
  const accountFolders = listNames(accountsFolder)
    .map((name) => NodePath.join(accountsFolder, name))
    .filter((path) => NodeFS.lstatSync(path).isDirectory());
  const original = pickNewest(listOriginals(notesDbPath, accountFolders, attachmentId));
  return readPicture(original) ?? readPreview(accountFolders, attachmentId);
}
