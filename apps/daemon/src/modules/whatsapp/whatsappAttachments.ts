// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import type { ParsedChatFile, ParsedChatLink } from "../chat/messages/chatMessage.ts";
import { isShownByWindow, namePicture } from "../files/fileHeaders.ts";
import { readTemplateText } from "./whatsappDetails.ts";
import { toMediaUrl } from "./whatsappFiles.ts";

/** What WhatsApp notes about the file, link, place or person in a message. */
export interface WhatsAppMediaRow {
  readonly type: number;
  /** What somebody wrote, or the name of a document. */
  readonly text: string;
  readonly path: string;
  readonly smallPath: string;
  /** Another small picture, for when that one is gone. */
  readonly otherSmallPath: string;
  /** The type of a file, or the card of a contact. */
  readonly mimeType: string;
  /** What it is called, or what somebody wrote with a file. */
  readonly title: string;
  readonly contactName: string;
  readonly mediaUrl: string;
  readonly sizeBytes: number;
  /** The height of a picture, or where a place is, when WhatsApp noted that. */
  readonly latitude: number | null;
  /** The width of a picture, or where a place is, when WhatsApp noted that. */
  readonly longitude: number | null;
  readonly seconds: number;
  /** Holds the words of a business message, which has no text. */
  readonly metadata: Uint8Array | null;
}

interface FileKind {
  readonly name: string;
  readonly mimeType: string;
  /** True when the text is what the file is called, and the title what somebody wrote with it. */
  readonly isNamed?: boolean;
  /** How wide it is shown, when that is smaller than it is. */
  readonly shownWidth?: number;
}

const PHOTO: FileKind = { name: "Photo.jpg", mimeType: "image/jpeg" };
const VIDEO: FileKind = { name: "Video.mp4", mimeType: "video/mp4" };
const DOCUMENT: FileKind = { name: "File", mimeType: "application/octet-stream", isNamed: true };
const FILE_KINDS = new Map<number, FileKind>([
  [1, PHOTO],
  [2, VIDEO],
  [3, { name: "Voice message.ogg", mimeType: "audio/ogg" }],
  [8, DOCUMENT],
  [11, { name: "GIF.mp4", mimeType: "video/mp4" }],
  [15, { name: "Sticker.webp", mimeType: "image/webp", shownWidth: 140 }],
  [20, PHOTO],
  [23, VIDEO],
  [24, DOCUMENT],
  [54, VIDEO],
]);
/** Endings of sounds that are not called what their type says. */
const SOUND_ENDINGS = new Map([
  ["mp4", "m4a"],
  ["mpeg", "mp3"],
]);
const NAME_ENDING_RE = /\.[a-z]\w{1,4}$/i;
/** The one ending that has no other way to write it, so that a name with another lost it. */
const PDF_ENDING = ".pdf";
const SMALL_PICTURE_TYPE = "image/jpeg";
const CONTACT = 4;
const PLACE = 5;
const LINK = 7;
/** The type of a message a business sent from a template. */
export const TEMPLATE = 19;
const GROUP_INVITE = 27;
/** Photos, videos and voice messages that only the phone may show, and only one time. */
const SHOWN_ONCE = new Map([
  [38, "Photo to view once on your phone"],
  [39, "Video to view once on your phone"],
  [53, "Voice message to play once on your phone"],
]);
const PHONE_LINE_RE = /^(?:item\d+\.)?TEL[^:\n]*:(.+)$/gm;

function describeContact({ contactName, title, mimeType: card }: WhatsAppMediaRow): string {
  const numbers = [...card.matchAll(PHONE_LINE_RE)].map(([, number = ""]) => number.trim());
  return `Contact: ${[contactName || title, ...numbers].filter(Boolean).join(", ")}`;
}

function describePlace({ title, latitude, longitude }: WhatsAppMediaRow): string {
  const name = title || "Location";
  if (latitude === null || longitude === null) return name;
  const place = `${String(latitude)},${String(longitude)}`;
  return `${name}\nhttps://maps.apple.com/?ll=${place}&q=${place}`;
}

/** What a message says when WhatsApp keeps its words beside the text, or has none to show. */
function describeMedia(row: WhatsAppMediaRow): string {
  const { type, title } = row;
  if (type === LINK) return row.mediaUrl;
  if (type === CONTACT) return describeContact(row);
  if (type === PLACE) return describePlace(row);
  if (type === TEMPLATE) return readTemplateText(row.metadata);
  if (type === GROUP_INVITE) return `Invitation to a group${title === "" ? "" : `: ${title}`}`;
  if (FILE_KINDS.has(type)) return title || readTemplateText(row.metadata);
  return SHOWN_ONCE.get(type) ?? "";
}

/** What a message says. A place leads to the map when it is known, whatever was written with it. */
export function readWhatsAppWords(row: WhatsAppMediaRow): string {
  if (FILE_KINDS.get(row.type)?.isNamed === true) return row.text === "" ? "" : row.title;
  if (row.type !== PLACE || row.text === "") return row.text || describeMedia(row);
  return `${row.text}\n${describePlace(row)}`;
}

function toSmallPictureUrl({ smallPath, otherSmallPath }: WhatsAppMediaRow): string | undefined {
  return (
    toMediaUrl(smallPath, SMALL_PICTURE_TYPE) ?? toMediaUrl(otherSmallPath, SMALL_PICTURE_TYPE)
  );
}

function measureShown({ longitude, latitude }: WhatsAppMediaRow, { shownWidth }: FileKind) {
  if (longitude === null || latitude === null || longitude <= 0 || latitude <= 0) return {};
  const width = shownWidth ?? longitude;
  return { width, height: Math.round((width * latitude) / longitude) };
}

/** What a file without a name of its own is called, with the ending that fits what it is. */
function nameFile({ name }: FileKind, mimeType: string): string {
  if (mimeType.startsWith("image/")) return namePicture(name, mimeType);
  if (!mimeType.startsWith("audio/")) return name;
  const sound = mimeType.slice("audio/".length).replace(/^x-/, "");
  return `${name.replace(/\.\w+$/, "")}.${SOUND_ENDINGS.get(sound) ?? sound}`;
}

/** What a document is called. WhatsApp can leave out the ending, which its own copy still has. */
function nameDocument({ text, title, path }: WhatsAppMediaRow, { name }: FileKind): string {
  const given = text || title || name;
  const ending = NodePath.extname(path);
  const isWhole =
    given.toLowerCase().endsWith(ending.toLowerCase()) ||
    (ending.toLowerCase() !== PDF_ENDING && NAME_ENDING_RE.test(given));
  return isWhole ? given : `${given}${ending}`;
}

/** Reads the file of a message. It has no address while WhatsApp did not download it. */
export function readWhatsAppFiles(row: WhatsAppMediaRow): ReadonlyArray<ParsedChatFile> {
  const kind = FILE_KINDS.get(row.type);
  if (kind === undefined) return [];
  const mimeType = row.mimeType.split(";", 1)[0]?.trim() || kind.mimeType;
  const canShowItself = mimeType.startsWith("image/") && isShownByWindow(mimeType);
  const isPlayed = /^(?:audio|video)\//.test(mimeType);
  const url = toMediaUrl(row.path, mimeType);
  const small = toSmallPictureUrl(row);
  return [
    {
      externalId: "file",
      name: kind.isNamed === true ? nameDocument(row, kind) : nameFile(kind, mimeType),
      mimeType,
      sizeBytes: row.sizeBytes,
      place: {
        url,
        previewUrl: canShowItself ? (url ?? small) : small,
        ...measureShown(row, kind),
        durationMs: isPlayed && row.seconds > 0 ? row.seconds * 1000 : undefined,
      },
    },
  ];
}

/** Reads what WhatsApp says about the link in a message. */
export function readWhatsAppLinks(row: WhatsAppMediaRow): ReadonlyArray<ParsedChatLink> {
  const { type, mediaUrl: url, title } = row;
  if (type !== LINK || title === "" || !/^https?:\/\//i.test(url)) return [];
  return [{ url, title, pictureUrl: toSmallPictureUrl(row) }];
}
