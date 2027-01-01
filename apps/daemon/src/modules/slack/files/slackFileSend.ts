// @effect-diagnostics globalFetch:off globalTimers:off
import type { StoreDb } from "../../../store/StoreDb.ts";
import { parseRetryAfterMs } from "../../chat/sync/httpRetryAfter.ts";
import {
  clearUploadedFiles,
  readUploadedFiles,
  rememberUploadedFiles,
} from "../../outbox/chat/chatOutboxReconcile.ts";
import type { ChatOutboxMessage, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { FileToSend } from "../../outbox/outgoingFiles.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { NEVER_CONNECTED } from "../../outbox/waitingForNetwork.ts";
import { classifySlackSendError } from "../messages/slackSendOutcome.ts";
import type { SlackContent } from "../messages/slackWritten.ts";
import { isSlackApiError, SlackApiError } from "../slackApiError.ts";
import {
  asRecord,
  asString,
  isTrustedSlackUrl,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";

const UPLOAD_TIMEOUT_MS = 120_000;
const LOOKUPS_FOR_MESSAGE = 6;
const LOOKUP_PAUSE_MS = 500;

interface SlackFileMessage {
  readonly row: ChatOutboxMessage;
  readonly externalId: string;
  readonly threadTs?: string | undefined;
  readonly content: SlackContent;
  readonly files: ReadonlyArray<FileToSend>;
  readonly workspaceTeamId?: string | undefined;
  readonly findRefusal: SendCheck;
}

type SlackCall = (
  method: string,
  params: Record<string, string>,
) => Promise<Record<string, unknown>>;

async function uploadFile(
  call: SlackCall,
  file: FileToSend,
  fetchImpl: typeof fetch,
): Promise<string> {
  const place = await call("files.getUploadURLExternal", {
    filename: file.name,
    length: String(file.bytes.length),
  });
  const url = asString(place["upload_url"]);
  if (!isTrustedSlackUrl(url)) throw new Error("Refused untrusted Slack upload URL.");
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: Buffer.from(file.bytes),
    redirect: "error",
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new SlackApiError({
      method: "file upload",
      code: `http_${String(response.status)}`,
      retryAfterMs: parseRetryAfterMs(response),
    });
  }
  return asString(place["file_id"]);
}

async function uploadFiles(
  call: SlackCall,
  files: ReadonlyArray<FileToSend>,
  deps: SlackApiDeps | undefined,
): Promise<ReadonlyArray<string>> {
  const ids: Array<string> = [];
  for (const file of files) ids.push(await uploadFile(call, file, deps?.fetchImpl ?? fetch));
  return ids;
}

/** Nobody sees an uploaded file before it is shared, so a failure here never leaves a message. */
function describeUploadFailure(error: unknown): OutboxDeliveryOutcome {
  if (isSlackApiError(error) && error.code === "http_413") {
    return { status: "failed", reason: "error:file_upload_size_restricted" };
  }
  const outcome = classifySlackSendError(error);
  return outcome.status === "failed"
    ? outcome
    : { status: "failed", reason: "error:upload_failed" };
}

const NOT_SEEN: OutboxDeliveryOutcome = { status: "uncertain", reason: "slack_message_not_seen" };

function matchesShareThread(share: Record<string, unknown>, threadTs: string | undefined): boolean {
  const ts = asString(share["ts"]);
  if (ts.length === 0) return false;
  const shareThreadTs = asString(share["thread_ts"]);
  if (threadTs !== undefined) return shareThreadTs === threadTs;
  return shareThreadTs.length === 0 || shareThreadTs === ts;
}

/** Slack does not answer with the message it made, so that is read from the file. */
async function readMessageOfFile(
  call: SlackCall,
  fileId: string,
  channelId: string,
  threadTs: string | undefined,
): Promise<OutboxDeliveryOutcome | undefined> {
  const info = await call("files.info", { file: fileId });
  const shares = asRecord(asRecord(info["file"])["shares"]);
  const places = [shares["public"], shares["private"]].flatMap(
    (share) => asRecord(share)[channelId] ?? [],
  );
  const match = places.map(asRecord).find((share) => matchesShareThread(share, threadTs));
  const ts = match === undefined ? "" : asString(match["ts"]);
  return ts.length > 0 ? { status: "confirmed", providerRef: `slack:${ts}` } : undefined;
}

const MAX_RATE_WAIT_MS = 15_000;

async function waitForMessage(
  call: SlackCall,
  fileId: string,
  channelId: string,
  threadTs: string | undefined,
): Promise<OutboxDeliveryOutcome> {
  let pauseMs = LOOKUP_PAUSE_MS;
  for (let attempt = 0; attempt < LOOKUPS_FOR_MESSAGE; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    pauseMs = LOOKUP_PAUSE_MS;
    try {
      const found = await readMessageOfFile(call, fileId, channelId, threadTs);
      if (found !== undefined) return found;
    } catch (error) {
      if (isSlackApiError(error) && error.code === "ratelimited" && error.retryAfterMs) {
        pauseMs = Math.max(LOOKUP_PAUSE_MS, Math.min(error.retryAfterMs, MAX_RATE_WAIT_MS));
      }
    }
  }
  return NOT_SEEN;
}

/** Looks whether an earlier try did arrive. Without an answer the message stays in doubt. */
async function findEarlierSend(
  call: SlackCall,
  fileId: string,
  channelId: string,
  threadTs: string | undefined,
): Promise<OutboxDeliveryOutcome | "expired" | undefined> {
  try {
    return await readMessageOfFile(call, fileId, channelId, threadTs);
  } catch (error) {
    if (isSlackApiError(error) && error.code === "file_not_found") return "expired";
    const outcome = classifySlackSendError(error);
    return isNeverConnected(outcome) ? outcome : NOT_SEEN;
  }
}

function isNeverConnected(outcome: OutboxDeliveryOutcome): boolean {
  return outcome.status === "failed" && outcome.reason === NEVER_CONNECTED;
}

async function shareFiles(
  call: SlackCall,
  message: SlackFileMessage,
  ids: ReadonlyArray<string>,
): Promise<OutboxDeliveryOutcome | undefined> {
  const { externalId, content, threadTs, files } = message;
  const text = content.blocks
    ? { blocks: JSON.stringify(content.blocks) }
    : { initial_comment: content.text };
  try {
    await call("files.completeUploadExternal", {
      files: JSON.stringify(ids.map((id, index) => ({ id, title: files[index]?.name }))),
      channel_id: externalId,
      ...(threadTs !== undefined && { thread_ts: threadTs }),
      ...(content.text.trim().length > 0 && text),
    });
    return undefined;
  } catch (error) {
    return classifySlackSendError(error);
  }
}

async function finishShare(
  store: StoreDb,
  call: SlackCall,
  message: SlackFileMessage,
  opts: { readonly ids: ReadonlyArray<string>; readonly reuseIds: boolean },
): Promise<OutboxDeliveryOutcome> {
  const { row, externalId, threadTs } = message;
  const refusal = message.findRefusal();
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  if (!rememberUploadedFiles(store, row.id, opts.ids)) return NOT_SEEN;
  const failure = await shareFiles(call, message, opts.ids);
  if (failure !== undefined) {
    if (isNeverConnected(failure)) return failure;
    if (opts.reuseIds && failure.status === "failed") {
      const found = await readMessageOfFile(call, opts.ids[0] ?? "", externalId, threadTs).catch(
        () => undefined,
      );
      if (found !== undefined) return found;
      clearUploadedFiles(store, row.id);
      return failure;
    }
    if (!opts.reuseIds) {
      if (failure.status === "failed") clearUploadedFiles(store, row.id);
      return failure;
    }
  }
  return waitForMessage(call, opts.ids[0] ?? "", externalId, threadTs);
}

/**
 * Sends files with their text as one Slack message. The ids of the uploads are kept first, so the
 * message is recognised when it arrives. Sending it again shares those same uploads, and only when
 * Slack does not show them yet, so that it never arrives twice.
 */
export async function sendSlackFiles(
  store: StoreDb,
  session: SlackWorkspaceSession,
  message: SlackFileMessage,
  deps: SlackApiDeps | undefined,
): Promise<OutboxDeliveryOutcome> {
  const { row, externalId, threadTs, workspaceTeamId } = message;
  const call: SlackCall = (method, params) =>
    slackPostForWorkspace({ method, session, params, workspaceTeamId, deps });
  const uploadedBefore = readUploadedFiles(row.payload);
  let reuseIds = uploadedBefore.length > 0;
  if (reuseIds) {
    const earlier = await findEarlierSend(call, uploadedBefore[0] ?? "", externalId, threadTs);
    if (earlier === "expired") reuseIds = false;
    else if (earlier !== undefined) return earlier;
  }
  let ids: ReadonlyArray<string>;
  try {
    ids = reuseIds ? uploadedBefore : await uploadFiles(call, message.files, deps);
  } catch (error) {
    return describeUploadFailure(error);
  }
  const held = await row.takeTurn?.();
  if (held !== undefined) return held;
  return finishShare(store, call, message, { ids, reuseIds });
}
