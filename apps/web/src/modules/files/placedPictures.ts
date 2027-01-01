import type { WrittenText } from "@airdust/contracts";
import { listPictureIds } from "@airdust/shared/writing/writtenText";

import type { AttachedFileItem } from "../../workspace/workspaceTypes.ts";

/** The files of the messages written since the start, for Undo and Paste to bring back. */
const known = new Map<string, AttachedFileItem>();

export function rememberFiles(files: ReadonlyArray<AttachedFileItem>): void {
  for (const file of files) known.set(file.id, file);
}

/** Whether a picture that is pasted still has its file here. */
export function isKnownFile(fileId: string): boolean {
  return known.has(fileId);
}

/**
 * Takes off the pictures that were removed from a text, and adds those that came back in it. Those
 * in the text come first, in its order.
 */
export function matchAttachments(
  attached: ReadonlyArray<AttachedFileItem>,
  before: WrittenText,
  after: WrittenText,
): ReadonlyArray<AttachedFileItem> {
  const placedIds = new Set(listPictureIds(after));
  const removedIds = new Set(listPictureIds(before).filter((id) => !placedIds.has(id)));
  const unplaced = attached.filter(({ id }) => !removedIds.has(id) && !placedIds.has(id));
  const attachedById = new Map(attached.map((file) => [file.id, file]));
  const placed = [...placedIds].flatMap((id) => attachedById.get(id) ?? known.get(id) ?? []);
  return [...placed, ...unplaced];
}
