// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";

import type { ChatFileRequest } from "../chat/sync/chatDriver.ts";
import { FileRefusedError } from "../chat/sync/chatProblem.ts";
import { readSentPart } from "../files/byteRange.ts";
import { whatsAppPath } from "./whatsappFolder.ts";

const MEDIA_FOLDER = "Media";
const FILE_SCHEME = "whatsapp-media:";

interface KeptMedia {
  readonly path: string;
  readonly sizeBytes: number;
}

/** Finds a file in the media folder below `parent`, or nothing when it is not on this Mac. */
export function findKeptMedia(parent: string, relativePath: string): KeptMedia | undefined {
  const base = NodePath.join(whatsAppPath(), parent);
  const path = NodePath.resolve(base, relativePath);
  if (!path.startsWith(NodePath.join(base, MEDIA_FOLDER) + NodePath.sep)) return undefined;
  const stat = NodeFS.statSync(path, { throwIfNoEntry: false });
  return stat?.isFile() === true ? { path, sizeBytes: stat.size } : undefined;
}

function findMessageMedia(relativePath: string): KeptMedia | undefined {
  return findKeptMedia("Message", relativePath);
}

/** The address Airdust keeps for a file of a message, while WhatsApp has it on this Mac. */
export function toMediaUrl(relativePath: string, mimeType: string): string | undefined {
  if (findMessageMedia(relativePath) === undefined) return undefined;
  const type = new URLSearchParams({ type: mimeType });
  return `${FILE_SCHEME}${encodeURIComponent(relativePath)}?${type.toString()}`;
}

/** Whether a file of a message is in WhatsApp's own folder, so that reading it downloads nothing. */
export function isWhatsAppMedia(url: string): boolean {
  return url.startsWith(FILE_SCHEME);
}

/** Reads a file of a message, or the part of it a player asks for. */
export async function fetchWhatsAppFile(
  url: string,
  { range, signal }: ChatFileRequest,
): Promise<Response> {
  const { protocol, pathname, searchParams } = new URL(url);
  const file =
    protocol === FILE_SCHEME ? findMessageMedia(decodeURIComponent(pathname)) : undefined;
  if (file === undefined) {
    throw new FileRefusedError({ message: "WhatsApp has no such file.", isAccessGone: false });
  }
  const { path, sizeBytes } = file;
  const part = readSentPart(range, sizeBytes);
  if (part === "invalid") {
    const headers = { "content-range": `bytes */${String(sizeBytes)}` };
    return new Response(null, { status: 416, headers });
  }
  const { status, start, end } = part;
  const headers = { ...part.headers, "content-type": searchParams.get("type") ?? "" };
  if (sizeBytes === 0) return new Response("", { status, headers });
  const opened = await NodeFSP.open(path);
  const stream = NodeStream.Readable.toWeb(opened.createReadStream({ start, end, signal }));
  return new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>, { status, headers });
}
