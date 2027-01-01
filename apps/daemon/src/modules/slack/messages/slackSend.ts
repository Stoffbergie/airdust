// @effect-diagnostics globalFetch:off
import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  classifyChatSendError,
  classifyChatSendStatus,
} from "../../chat/messages/chatSendFailure.ts";
import { findChatThreadRoot } from "../../chat/store/messages/chatThreadRoot.ts";
import { parseRetryAfterMs } from "../../chat/sync/httpRetryAfter.ts";
import { buildChatClientMessageId } from "../../outbox/chat/chatClientMessageId.ts";
import { listMessageParts, splitChatMessage } from "../../outbox/chat/splitChatMessage.ts";
import type {
  ChatOutboxMessage,
  ClaimedOutboxRow,
  OutboxDeliveryOutcome,
} from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { readWritten } from "../../outbox/writtenContent.ts";
import { sendSlackFiles } from "../files/slackFileSend.ts";
import {
  getUnlockedSlackSession,
  readMissingSlackSessionProblem,
} from "../signIn/slackSessionReader.ts";
import {
  asString,
  isSlackWorkspaceId,
  isTrustedSlackUrl,
  resolveSlackTeamScope,
  SLACK_TEAM_SCOPE_RETRY_CODES,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";
import { classifySlackSendCode } from "./slackSendOutcome.ts";
import { escapeSlackText, type SlackContent, toSlackContent } from "./slackWritten.ts";

type SlackSendDeps = SlackApiDeps & { readonly findRefusal?: SendCheck };

const SLACK_POST_URL = "https://slack.com/api/chat.postMessage";
const SLACK_SEND_TIMEOUT_MS = 15_000;

function resolveChatBody(row: ClaimedOutboxRow): string {
  if (typeof row.payload["body"] === "string") {
    return row.payload["body"].trim();
  }
  const paragraphs = parseJsonSafe<Array<string>>(
    typeof row.payload["bodyParagraphsJson"] === "string"
      ? row.payload["bodyParagraphsJson"]
      : "[]",
    [],
  );
  const closing = typeof row.payload["closingText"] === "string" ? row.payload["closingText"] : "";
  return [...paragraphs, ...(closing.length > 0 ? [closing] : [])].join("\n\n").trim();
}

/** Text without formatting information, such as a draft of an agent, may have its own marks. */
function resolveContent(row: ClaimedOutboxRow): SlackContent {
  const written = readWritten(row.payload["written"]);
  return written === undefined
    ? { text: escapeSlackText(resolveChatBody(row)) }
    : toSlackContent(written);
}

function hasSlackAttachments(payload: Record<string, unknown>): boolean {
  const hasNamed =
    Array.isArray(payload["attachmentNames"]) &&
    payload["attachmentNames"].some((n) => typeof n === "string" && n.trim().length > 0);
  if (hasNamed) return true;
  const draftFiles =
    typeof payload["attachmentsJson"] === "string"
      ? parseJsonSafe<Array<unknown>>(payload["attachmentsJson"], [])
      : [];
  return draftFiles.length > 0;
}

function readWorkspaceTeamId(metaJson: string): string | undefined {
  const teamId = asString(parseJsonSafe<Record<string, unknown>>(metaJson, {})["workspaceTeamId"]);
  return isSlackWorkspaceId(teamId) ? teamId : undefined;
}

function validateSlackTarget(
  store: StoreDb,
  row: ChatOutboxMessage,
):
  | {
      readonly ok: true;
      readonly externalId: string;
      readonly threadTs?: string | undefined;
      readonly workspaceTeamId?: string | undefined;
    }
  | { readonly ok: false; readonly reason: string } {
  const channelId = typeof row.payload["channelId"] === "string" ? row.payload["channelId"] : "";
  if (channelId.length === 0) return { ok: false, reason: "error:missing_channel_id" };
  const container = sqlGet<{
    readonly account_id: string;
    readonly source: string;
    readonly external_id: string;
    readonly meta_json: string;
  }>(
    store.db,
    `SELECT account_id, source, external_id, meta_json FROM containers WHERE id = ?`,
    channelId,
  );
  if (
    container === undefined ||
    container.source !== "slack" ||
    container.account_id !== row.accountId
  ) {
    return { ok: false, reason: "error:channel_account_mismatch" };
  }
  const { accountId } = row;
  const parentId = asString(row.payload["parentId"]);
  const threadTs =
    parentId.length > 0 ? findChatThreadRoot(store, { channelId, accountId, parentId }) : undefined;
  if (parentId.length > 0 && threadTs === undefined) {
    return { ok: false, reason: "error:parent_channel_mismatch" };
  }
  if (resolveContent(row).text.length === 0 && row.files === undefined)
    return { ok: false, reason: "error:empty_message_body" };
  return {
    ok: true,
    externalId: container.external_id,
    threadTs,
    workspaceTeamId: readWorkspaceTeamId(container.meta_json),
  };
}

async function parseSlackPostResponse(response: Response): Promise<OutboxDeliveryOutcome> {
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    return { status: "failed", reason: "error:slack_redirect_refused" };
  }
  if (!response.ok) {
    return classifyChatSendStatus(response.status, parseRetryAfterMs(response));
  }
  const data = (await response.json()) as Record<string, unknown>;
  if (data["ok"] !== true) {
    return classifySlackSendCode(typeof data["error"] === "string" ? data["error"].trim() : "");
  }
  const ts = typeof data["ts"] === "string" ? data["ts"].trim() : "";
  return ts.length > 0
    ? { status: "confirmed", providerRef: `slack:${ts}` }
    : { status: "uncertain", reason: "slack_missing_ts" };
}

function isSafeTeamScopeReject(outcome: OutboxDeliveryOutcome): boolean {
  if (outcome.status !== "failed" || !outcome.reason.startsWith("error:")) return false;
  return SLACK_TEAM_SCOPE_RETRY_CODES.has(outcome.reason.slice("error:".length));
}

async function postSlackMessageRequest(
  session: SlackWorkspaceSession,
  params: Record<string, string>,
  deps?: SlackApiDeps,
): Promise<OutboxDeliveryOutcome> {
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const response = await fetchImpl(SLACK_POST_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.xoxcToken}`,
      Cookie: `d=${session.dCookie}`,
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
    },
    body: new URLSearchParams(params).toString(),
    redirect: "error",
    signal: AbortSignal.timeout(SLACK_SEND_TIMEOUT_MS),
  });
  return parseSlackPostResponse(response);
}

async function postSlackMessageDirect(
  session: SlackWorkspaceSession,
  args: {
    readonly channelId: string;
    readonly content: SlackContent;
    readonly clientMessageId: string;
    readonly threadTs?: string | undefined;
    readonly workspaceTeamId?: string | undefined;
  },
  deps?: SlackSendDeps,
): Promise<OutboxDeliveryOutcome> {
  if (!isTrustedSlackUrl(SLACK_POST_URL)) {
    return { status: "failed", reason: "error:untrusted_slack_url" };
  }
  const { text, blocks } = args.content;
  const baseParams: Record<string, string> = {
    channel: args.channelId,
    text,
    client_msg_id: args.clientMessageId,
  };
  if (blocks !== undefined) baseParams["blocks"] = JSON.stringify(blocks);
  if (args.threadTs !== undefined && args.threadTs.length > 0) {
    baseParams["thread_ts"] = args.threadTs;
  }
  const targetTeamId = resolveSlackTeamScope(session, args.workspaceTeamId);
  if (targetTeamId === undefined) {
    return postSlackMessageRequest(session, baseParams, deps);
  }
  const scoped = await postSlackMessageRequest(
    session,
    { ...baseParams, team_id: targetTeamId },
    deps,
  );
  if (!isSafeTeamScopeReject(scoped)) return scoped;
  const refusal = deps?.findRefusal?.();
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  return postSlackMessageRequest(session, baseParams, deps);
}

/**
 * Outbound Slack send adapter — lint-restricted to `outboxDispatcher.ts` only. Enforces
 * per-workspace account ownership and pinned HTTPS Slack API with no redirects.
 */
export async function sendSlackOutboxRow(
  store: StoreDb,
  row: ChatOutboxMessage,
  findRefusal: SendCheck,
  deps?: SlackApiDeps,
): Promise<OutboxDeliveryOutcome> {
  if (hasSlackAttachments(row.payload)) {
    return { status: "failed", reason: "error:attachments_unsupported" };
  }
  const session = getUnlockedSlackSession(row.accountId);
  if (session === undefined) {
    const isUnreachable = readMissingSlackSessionProblem(row.accountId) === "unreachable";
    return { status: "failed", reason: isUnreachable ? "error:offline" : "error:signed_out" };
  }
  const target = validateSlackTarget(store, row);
  if (!target.ok) return { status: "failed", reason: target.reason };
  const kept = splitChatMessage(store, row, listMessageParts(row));
  const content = resolveContent(kept);
  if (kept.files !== undefined) {
    const message = { ...target, content, row: kept, files: kept.files, findRefusal };
    return sendSlackFiles(store, session, message, deps);
  }
  const held = await row.takeTurn?.();
  if (held !== undefined) return held;
  const refusal = findRefusal();
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  try {
    return await postSlackMessageDirect(
      session,
      {
        channelId: target.externalId,
        content,
        clientMessageId: buildChatClientMessageId("slack", row.id),
        threadTs: target.threadTs,
        workspaceTeamId: target.workspaceTeamId,
      },
      { ...deps, findRefusal },
    );
  } catch (err) {
    return classifyChatSendError(err);
  }
}
