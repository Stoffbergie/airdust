import { isTextType, readFileType } from "@airdust/shared/fileTypes";

import { readShownMessage } from "../adapters/mail/attachmentReader.ts";
import { decodeAttachmentBytes } from "../adapters/mail/emlxParser.ts";
import { decodeText } from "../adapters/mail/mimeDecoding.ts";
import { fetchWhatsAppFile, isWhatsAppMedia } from "../adapters/whatsapp/whatsappFiles.ts";
import { queryMessageFiles } from "../store/chatFiles.ts";
import {
  type KeptFilesSource,
  mayKeepFiles,
  openKeptFile,
  readKeptFile,
} from "../store/keptFiles.ts";
import type { AttachmentPlace, FileText } from "../store/scopedAttachments.ts";
import { findChatFile, toPlace } from "./chatFileSource.ts";
import { findCharset } from "./fileHeaders.ts";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

interface FileOnMac {
  readonly mimeType: string;
  /** How its letters are written, when a mail says so. */
  readonly charset?: string | undefined;
  readonly sizeBytes: number;
  /** Nothing when the file itself is not on this Mac. */
  readonly read: (() => Promise<Buffer | undefined>) | undefined;
}

function findMailFiles(
  { store }: KeptFilesSource,
  { messageId, name }: AttachmentPlace,
): ReadonlyArray<FileOnMac> {
  const attachments = readShownMessage(store, messageId)?.attachments ?? [];
  return attachments
    .filter(({ filename, isInline }) => filename === name && !isInline)
    .map((attachment) => ({
      ...attachment,
      read: attachment.isDownloaded ? async () => decodeAttachmentBytes(attachment) : undefined,
    }));
}

async function readFromWhatsApp(url: string): Promise<Buffer> {
  const range = `bytes=0-${String(MAX_FILE_BYTES)}`;
  const { signal } = new AbortController();
  const response = await fetchWhatsAppFile(url, { range, signal });
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Only finds what was read before, or what WhatsApp has on this Mac, as looking at any other file
 * is what makes the app download it.
 */
function findChatFiles(
  source: KeptFilesSource,
  { messageId: itemId, name }: AttachmentPlace,
): ReadonlyArray<FileOnMac> {
  return queryMessageFiles(source.store.db, itemId)
    .filter((file) => file.name === name)
    .map(({ id: partId, mimeType, sizeBytes }) => {
      const file = findChatFile(source.store, { itemId, partId }, "whole");
      const read = async () => {
        if (file?.url !== undefined && isWhatsAppMedia(file.url)) return readFromWhatsApp(file.url);
        const kept = file && (await openKeptFile(toPlace({ source, itemId, partId }, file)));
        return kept && readKeptFile(kept, MAX_FILE_BYTES + 1);
      };
      return { mimeType, sizeBytes, read };
    });
}

/** Goes by the bytes, and by what the mail says for letters that they do not tell. */
function toText(bytes: Buffer, charset: string | undefined): string {
  const found = findCharset(bytes);
  return found === "windows-1252"
    ? decodeText(bytes, charset ?? found)
    : new TextDecoder(found).decode(bytes);
}

/** Reads the text of a file from what is on this Mac, without downloading anything. */
export async function readAgentFile(
  source: KeptFilesSource,
  place: AttachmentPlace,
): Promise<FileText> {
  const files = (place.kind === "mail" ? findMailFiles : findChatFiles)(source, place);
  const [file] = files;
  if (files.length > 1) return { problem: "sameName" };
  if (file === undefined) return { problem: "notHere" };
  if (!isTextType(readFileType({ name: place.name, mimeType: file.mimeType }))) {
    return { problem: "noText" };
  }
  if (file.sizeBytes > MAX_FILE_BYTES) return { problem: "tooLarge" };
  const bytes = await file.read?.().catch(() => undefined);
  if (bytes === undefined) {
    return { problem: place.kind === "chat" && !mayKeepFiles(source) ? "notKept" : "notHere" };
  }
  if (bytes.length > MAX_FILE_BYTES) return { problem: "tooLarge" };
  return { text: toText(bytes, file.charset) };
}
