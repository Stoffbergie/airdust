import { isReadOnThisMac } from "../adapters/chatReach.ts";
import { readShownMessage } from "../adapters/mail/attachmentReader.ts";
import { decodeAttachmentBytes } from "../adapters/mail/emlxParser.ts";
import { queryMessageFiles } from "../store/chatFiles.ts";
import type { KeptFilesSource } from "../store/keptFiles.ts";
import type { AttachmentPlace, FileProblem, FileText } from "../store/scopedAttachments.ts";
import { readAgentChatFile } from "./agentChatFile.ts";
import { findTextReader } from "./agentFileText.ts";
import { findChatFile } from "./chatFileSource.ts";

interface FoundFile {
  readonly mimeType: string;
  /** How its letters are written, when a mail says so. */
  readonly charset?: string | undefined;
  readonly sizeBytes: number;
  readonly read: () => Promise<Buffer | FileProblem>;
}

function findMailFiles(
  { store }: KeptFilesSource,
  { messageId, name }: AttachmentPlace,
): ReadonlyArray<FoundFile> {
  const attachments = readShownMessage(store, messageId)?.attachments ?? [];
  return attachments
    .filter(({ filename, isInline }) => filename === name && !isInline)
    .map((attachment) => ({
      ...attachment,
      read: async () =>
        attachment.isDownloaded ? decodeAttachmentBytes(attachment) : { problem: "notHere" },
    }));
}

function findChatFiles(
  source: KeptFilesSource,
  { messageId: itemId, name }: AttachmentPlace,
): ReadonlyArray<FoundFile> {
  return queryMessageFiles(source.store.db, itemId)
    .filter((file) => file.name === name)
    .flatMap(({ id: partId, mimeType, sizeBytes, isPlaceMissing }) => {
      const file = findChatFile(source.store, { itemId, partId }, "whole");
      if (file === undefined) return [];
      const isWaitedFor = isPlaceMissing === true || isReadOnThisMac(file.accountId);
      const read = async (): Promise<Buffer | FileProblem> =>
        file.url === undefined && isWaitedFor
          ? { problem: "notHere" }
          : readAgentChatFile(file, { source, itemId, partId });
      return [{ mimeType, sizeBytes, read }];
    });
}

/** Reads the text of a file. One of a chat that is not on this Mac is downloaded first. */
export async function readAgentFile(
  source: KeptFilesSource,
  place: AttachmentPlace,
): Promise<FileText> {
  const files = (place.kind === "mail" ? findMailFiles : findChatFiles)(source, place);
  const [file] = files;
  if (files.length > 1) return { problem: "sameName" };
  if (file === undefined) return { problem: "notHere" };
  const reader = findTextReader({ ...file, name: place.name });
  if (reader === undefined) return { problem: "noText" };
  if (file.sizeBytes > reader.maxBytes) return { problem: "tooLarge" };
  const bytes = await file.read().catch((): FileProblem => ({ problem: "notHere" }));
  if ("problem" in bytes) return bytes;
  if (bytes.length > reader.maxBytes) return { problem: "tooLarge" };
  return reader.readText(bytes);
}
