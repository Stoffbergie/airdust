// @effect-diagnostics globalDate:off globalTimers:off
import type { AppFilesOnMac } from "../appModule.ts";
import { findChatAppOf } from "../appModules.ts";
import { waitForFirstChatListing } from "../chat/list/chatOpenedConversations.ts";
import { findUsableConversation } from "../chat/reading/chatReading.ts";
import { isFileRefusedError } from "../chat/sync/chatProblem.ts";
import { noteChatProblem } from "../chat/sync/chatReach.ts";
import { createCollector, readWithinLimit } from "../files/chatFileReading.ts";
import {
  type ChatFilePart,
  type ChatFileSource,
  dropCopies,
  toPlace,
  UNCHANGED_FOR_MS,
} from "../files/chatFileSource.ts";
import { type KeptFilePlace, openKeptFile, readKeptFile } from "../files/store/keptFiles.ts";
import type { FileProblem } from "./scoped/scopedAttachments.ts";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** An assistant waits for half a minute at most, and part of that can be gone by now. */
const FETCH_TIMEOUT_MS = 20_000;

async function readFromMac(files: AppFilesOnMac, url: string): Promise<Buffer> {
  const range = `bytes=0-${String(MAX_FILE_BYTES)}`;
  const { signal } = new AbortController();
  const response = await files.fetch(url, { range, signal });
  return Buffer.from(await response.arrayBuffer());
}

async function readKept(place: KeptFilePlace, keptSinceMs: number): Promise<Buffer | undefined> {
  const kept = await openKeptFile(place);
  if (kept === undefined) return undefined;
  if (kept.keptAtMs >= keptSinceMs) return readKeptFile(kept, MAX_FILE_BYTES + 1);
  await kept.handle.close();
  return undefined;
}

/** Downloads a file from Teams or Slack like the app does, and keeps it when files are kept. */
async function download(
  file: ChatFileSource & { readonly url: string },
  part: ChatFilePart,
): Promise<Buffer | FileProblem> {
  const collector = createCollector(toPlace(part, file));
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
  try {
    await waitForFirstChatListing(file.containerId, abort.signal);
    const conversation = findUsableConversation(file.containerId, part.source.store);
    if (conversation === undefined) return { problem: "notConnected" };
    const request = { isWebPage: file.mimeType === "text/html", signal: abort.signal };
    const response = await conversation.driver.fetchFile(file.url, request);
    const bytes = await readWithinLimit(response, collector, abort);
    if (bytes === undefined) return { problem: "tooLarge" };
    await collector.save(file.name, file.mimeType);
    return bytes;
  } catch (error) {
    const isFileRefused = isFileRefusedError(error);
    if (isFileRefused) await dropCopies(error.isAccessGone, file, part);
    const isRefused = isFileRefused || noteChatProblem(file.accountId, error) === "refused";
    return { problem: isRefused ? "refused" : "notConnected" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads a file of a chat from this Mac, or else from Teams or Slack. A document that people may
 * have changed is asked for again after a while, and taken as it was when there is no answer.
 */
export async function readAgentChatFile(
  file: ChatFileSource,
  part: ChatFilePart,
): Promise<Buffer | FileProblem> {
  const { url } = file;
  if (url === undefined) return { problem: "refused" };
  const filesOnMac = findChatAppOf(file.accountId)?.filesOnMac;
  if (filesOnMac?.has(url) === true) return readFromMac(filesOnMac, url);
  const place = toPlace(part, file);
  const keptSinceMs = file.mayChange === true ? Date.now() - UNCHANGED_FOR_MS : 0;
  const kept = await readKept(place, keptSinceMs);
  if (kept !== undefined) return kept;
  const found = await download({ ...file, url }, part);
  const isUnanswered = "problem" in found && found.problem === "notConnected";
  return (isUnanswered ? await readKept(place, 0) : undefined) ?? found;
}
