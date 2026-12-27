import { isOfficeType, readFileType } from "@airdust/shared/fileTypes";

import { isSharePointFile, toSharePointPlace } from "../adapters/teams/sharePointFiles.ts";
import { findStoredChatFile, type StoredChatFile } from "../store/chatFiles.ts";
import { findLinkPicture } from "../store/chatMessageBody.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isReadByWindow, isShownByWindow } from "./fileHeaders.ts";

/** A file, small picture or link picture of a chat message, before it is asked for. */
export interface ChatFileSource {
  readonly name: string;
  readonly mimeType: string;
  readonly accountId: string;
  readonly containerId: string;
  readonly url?: string | undefined;
  /** True for a document people go on working on under the same address. */
  readonly mayChange?: boolean | undefined;
}

function findWhole({ place, ...file }: StoredChatFile): ChatFileSource {
  if (place.url !== undefined || place.webUrl === undefined) return { ...file, url: place.url };
  const url = toSharePointPlace(place.webUrl, file.mimeType)?.url;
  return { ...file, url, mayChange: !file.mimeType.startsWith("image/") };
}

function findPreview(stored: StoredChatFile): ChatFileSource {
  const { place, ...file } = stored;
  if (place.previewUrl !== undefined) return { ...file, url: place.previewUrl };
  const whole = findWhole(stored);
  if (place.url !== undefined || place.webUrl === undefined) return whole;
  const url = toSharePointPlace(place.webUrl, file.mimeType)?.previewUrl;
  if (!isOfficeType(file.mimeType)) return { ...whole, url };
  return { ...whole, url, name: `${file.name}.pdf`, mimeType: "application/pdf" };
}

/** Finds a file or picture in a chat message, or nothing when it may not be read. */
export function findChatFile(
  { db }: StoreDb,
  { itemId, partId }: { readonly itemId: string; readonly partId: string },
  size: "whole" | "preview",
): ChatFileSource | undefined {
  const picture = findLinkPicture(db, itemId, partId);
  if (picture !== undefined) return { name: "Preview", mimeType: "image/*", ...picture };
  const found = findStoredChatFile(db, itemId, partId);
  if (found === undefined) return undefined;
  const stored = { ...found, mimeType: readFileType(found) };
  return size === "preview" ? findPreview(stored) : findWhole(stored);
}

/**
 * What a file is: by its message when the window reads it, else by its answer or kept copy.
 * SharePoint does not always say what a picture is, so its message is believed there too.
 */
export function findType({ name, mimeType, url = "" }: ChatFileSource, saidType: string): string {
  if (isReadByWindow(mimeType)) return mimeType;
  if (isSharePointFile(url) && isShownByWindow(mimeType)) return mimeType;
  return readFileType({ name, mimeType: saidType });
}

const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|bmp|svg|avif|heic|ico|tiff?)$/i;

/** Names a pasted picture after what it turned out to be, so it opens once it is saved. */
export function nameFile(file: ChatFileSource, mimeType: string): string {
  if (file.mimeType !== "image/*" || !mimeType.startsWith("image/")) return file.name;
  const extension = mimeType
    .slice("image/".length)
    .replace("jpeg", "jpg")
    .replace("svg+xml", "svg");
  const base = file.name.replace(IMAGE_EXTENSION_RE, "");
  return `${base}.${extension}`;
}
