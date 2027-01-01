import { readFileType } from "@airdust/shared/files/fileTypes";

import type { StoreDb } from "../../store/StoreDb.ts";
import { findStoredChatFile, type StoredChatFile } from "../chat/store/messages/chatFiles.ts";
import { findLinkPicture } from "../chat/store/messages/chatMessageBody.ts";
import { isSharePointFile, toSharePointPlaces } from "../links/sharePointLinks.ts";
import { isReadByWindow, isShownByWindow, namePicture } from "./fileHeaders.ts";
import { dropKeptFile, type KeptFilePlace, type KeptFilesSource } from "./store/keptFiles.ts";

const SIZES = ["whole", "preview", "pdf"] as const;
/** How long a document is taken as it was before it is asked for again. */
export const UNCHANGED_FOR_MS = 10 * 60_000;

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

/** A file as it is, a small picture of it, or a PDF SharePoint makes of a document. */
export type ChatFileSize = "whole" | "preview" | "pdf";

function chooseUrl({ place, mimeType }: StoredChatFile, size: ChatFileSize): string | undefined {
  const isShared = place.url === undefined && place.webUrl !== undefined;
  const shared = isShared ? toSharePointPlaces(place.webUrl) : undefined;
  if (size === "pdf") return shared?.pdf;
  const whole = place.url ?? shared?.whole;
  if (size === "whole") return whole;
  return place.previewUrl ?? (mimeType.startsWith("image/") ? shared?.picture : undefined) ?? whole;
}

/** Finds a file or picture in a chat message, or nothing when it may not be read. */
export function findChatFile(
  { db }: StoreDb,
  { itemId, partId }: { readonly itemId: string; readonly partId: string },
  size: ChatFileSize,
): ChatFileSource | undefined {
  const picture = findLinkPicture(db, itemId, partId);
  if (picture !== undefined) return { name: "Preview", mimeType: "image/*", ...picture };
  const found = findStoredChatFile(db, itemId, partId);
  if (found === undefined) return undefined;
  const { place: _place, ...file } = { ...found, mimeType: readFileType(found) };
  const url = chooseUrl(found, size);
  if (size === "pdf") {
    return { ...file, url, name: `${file.name}.pdf`, mimeType: "application/pdf", mayChange: true };
  }
  const isPictureOf = size === "preview" && url !== undefined && url === found.place.previewUrl;
  if (isPictureOf && url !== found.place.url) return { ...file, url, mimeType: "image/*" };
  const isShared = url !== undefined && isSharePointFile(url);
  return { ...file, url, mayChange: isShared && !file.mimeType.startsWith("image/") };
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

/** One file or picture of a chat message. */
export interface ChatFilePart {
  readonly source: KeptFilesSource;
  readonly itemId: string;
  readonly partId: string;
}

/** Where a file of a message is kept on this Mac once it was read. */
export function toPlace(
  part: ChatFilePart,
  { accountId, url = "" }: ChatFileSource,
): KeptFilePlace {
  return {
    source: part.source,
    owner: accountId,
    name: [part.itemId, part.partId, url].join("\0"),
  };
}

/** Names a pasted picture after what it turned out to be, so it opens once it is saved. */
export function nameFile(file: ChatFileSource, mimeType: string): string {
  if (file.mimeType !== "image/*" || !mimeType.startsWith("image/")) return file.name;
  return namePicture(file.name, mimeType);
}

/** Lets go of every copy of a file nobody may read any more, or of the one picture or PDF of it. */
export async function dropCopies(
  isAccessGone: boolean,
  refused: ChatFileSource,
  part: ChatFilePart,
): Promise<void> {
  const files = SIZES.map((size) => findChatFile(part.source.store, part, size));
  const [whole] = files;
  const isAllGone = isAccessGone || whole?.url === refused.url;
  for (const file of isAllGone ? files : [refused]) {
    if (file !== undefined) await dropKeptFile(toPlace(part, file));
  }
}
