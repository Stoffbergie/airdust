import type { AttachmentView, ChatBodyBlock } from "@airdust/contracts";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";

/** How a file of a message is shown. */
type FileLook = "photo" | "video" | "sound" | "file";

/** What the window can show by itself. */
const SHOWN_PICTURE = /^image\/(?:png|jpe?g|gif|webp|avif)$/;

/** A message that only the window has, whose files are found by their own id. */
const UNSENT_MESSAGE = /^(?:sending|unsent)-/;

/** Whether a message is only in the window, so that its files cannot be opened or saved yet. */
export function isOnlyInWindow(itemId: string): boolean {
  return UNSENT_MESSAGE.test(itemId);
}

/** Whether the files of a message are read from this Mac, so that reading one downloads nothing. */
export function isReadFromThisMac(itemId: string): boolean {
  return itemId.startsWith("whatsapp-msg:");
}

/** The file as it can be opened and saved: not at all while its message is only in the window. */
export function withFileActions(itemId: string, file: AttachmentView): AttachmentView {
  return isOnlyInWindow(itemId) ? { ...file, isDownloaded: false } : file;
}

/** Where the window reads a file that was not sent yet. */
export function toUnsentFileUrl(fileId: string): string {
  return `/api/attachments/unsent/${encodeURIComponent(fileId)}?inline=1`;
}

/** Where the window reads a file from: whole, the start of a text, or the small picture of it. */
export function toFileUrl(
  itemId: string,
  partId: string,
  size: "whole" | "start" | "preview" | "pdf",
): string {
  if (isOnlyInWindow(itemId)) return toUnsentFileUrl(partId.replace(/^.*:/, ""));
  const base = `/api/attachments/${encodeURIComponent(itemId)}/${encodeURIComponent(partId)}?inline=1`;
  return size === "whole" ? base : `${base}&size=${size}`;
}

/** The best picture of a photo the window can show, which for some kinds is only the small one. */
export function toPhotoUrl(itemId: string, photo: AttachmentView): string {
  if (!photo.isDownloaded) return toFileUrl(itemId, photo.id, "preview");
  const mimeType = photo.mimeType.toLowerCase();
  const canShowWhole = SHOWN_PICTURE.test(mimeType) || photo.hasPreview !== true;
  return toFileUrl(itemId, photo.id, canShowWhole ? "whole" : "preview");
}

/** Whether the browser can display the full-size photo when its thumbnail fails. */
export function canShowWholePhoto(photo: AttachmentView): boolean {
  const mimeType = photo.mimeType.toLowerCase();
  return photo.isDownloaded && (SHOWN_PICTURE.test(mimeType) || mimeType === "image/*");
}

function findLook(file: AttachmentView): FileLook {
  const mimeType = file.mimeType.toLowerCase();
  const isPicture = mimeType.startsWith("image/");
  if (isPicture && file.hasPreview === true) return "photo";
  if (!file.isDownloaded) return "file";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "sound";
  const canShow = SHOWN_PICTURE.test(mimeType) || mimeType === "image/*";
  return isPicture && canShow ? "photo" : "file";
}

/** Sorts the files of a message by how they are shown. One that cannot be shown stays a file. */
export function groupFiles(
  files: ReadonlyArray<AttachmentView>,
  notShownIds: ReadonlySet<string>,
): Readonly<Record<FileLook, ReadonlyArray<AttachmentView>>> {
  const groups: Record<FileLook, Array<AttachmentView>> = {
    photo: [],
    video: [],
    sound: [],
    file: [],
  };
  for (const file of files) groups[notShownIds.has(file.id) ? "file" : findLook(file)].push(file);
  return groups;
}

/** Lists the files of a message that stand between its words, in these parts of it. */
export function findPlacedFiles(
  { attachments }: ChatEntry,
  blocks: ReadonlyArray<ChatBodyBlock>,
): ReadonlyArray<AttachmentView> {
  return blocks
    .flatMap(({ pictureIds = [] }) => pictureIds)
    .flatMap((pictureId) => attachments.find((file) => file.id.endsWith(`:${pictureId}`)) ?? []);
}
