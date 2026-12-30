// @effect-diagnostics nodeBuiltinImport:off
import type * as NodeHttp from "node:http";

import { KnownFailure } from "@airdust/shared/knownFailure";

import { sniffRasterImage } from "../adapters/rasterImage.ts";
import { guessMimeType } from "../adapters/teams/teamsMedia.ts";
import {
  isStillKept,
  MAX_ATTACHMENT_BYTES,
  type OutgoingFile,
  saveOutgoingFile,
} from "../outbox/outgoingFiles.ts";
import type { DaemonRuntime } from "./DaemonRuntime.ts";
import {
  parseRequestUrl,
  readBearerToken,
  readRequestBytes,
  sendFailure,
  sendJson,
} from "./httpHelpers.ts";

const MAX_KEPT_FILES = 50;
const UNKNOWN_TYPE = "application/octet-stream";
const RECOGNISED_PICTURE_RE = /^image\/(?:png|jpeg|gif|webp)$/;

/** A file as a connection hands it over. */
export interface HandedFile {
  readonly name: string;
  readonly bytes: Buffer;
}

/** Tells what a file is by its contents. A name that says picture is not enough to be one. */
function readMimeType({ name, bytes }: HandedFile): string {
  const guessed = guessMimeType(name);
  const named = RECOGNISED_PICTURE_RE.test(guessed) ? UNKNOWN_TYPE : guessed;
  return sniffRasterImage(bytes) ?? named;
}

/**
 * The files that each connection handed over to send. A connection finds only its own, and only
 * until it went out with a mail or Airdust is started again. What a draft holds stays with it.
 */
export class AgentUploads {
  private readonly filesOf = new Map<string, ReadonlyArray<OutgoingFile>>();
  private readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  add(connectionId: string, handed: HandedFile): OutgoingFile {
    if (handed.bytes.length === 0) throw new KnownFailure("This file is empty");
    const mimeType = readMimeType(handed);
    const file = saveOutgoingFile(this.dataDir, { ...handed, mimeType });
    const files = [...(this.filesOf.get(connectionId) ?? []), file];
    this.filesOf.set(connectionId, files.slice(-MAX_KEPT_FILES));
    return file;
  }

  /** Finds the files with these ids, each once, and refuses when one is not of this connection. */
  find(connectionId: string, ids: ReadonlyArray<string>): ReadonlyArray<OutgoingFile> {
    const own = this.filesOf.get(connectionId) ?? [];
    const files = [...new Set(ids)].map((id) => {
      const file = own.find((one) => one.id === id && isStillKept(this.dataDir, id));
      if (file !== undefined) return file;
      throw new KnownFailure(`There is no file ${id}. Hand it over again with airdust attach`);
    });
    const totalBytes = files.reduce((total, { sizeBytes }) => total + sizeBytes, 0);
    if (totalBytes > MAX_ATTACHMENT_BYTES) {
      throw new KnownFailure("Files can be 20 MB together at most");
    }
    return files;
  }
}

/** Receives a file that a connection wants to send, as a raw request body. */
export async function receiveAgentFile(
  runtime: DaemonRuntime,
  req: NodeHttp.IncomingMessage,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  try {
    const bytes = await readRequestBytes(req, MAX_ATTACHMENT_BYTES);
    const save = runtime.openUpload(readBearerToken(req));
    if (bytes === undefined) throw new KnownFailure("A file can be 20 MB at most");
    const name = parseRequestUrl(req)?.searchParams.get("name") ?? "";
    const file = save({ name, bytes });
    sendJson(res, 200, { ok: true, data: { id: file.id, name: file.name, bytes: file.sizeBytes } });
  } catch (error) {
    sendFailure(res, error, "Could not save the file");
  }
}
