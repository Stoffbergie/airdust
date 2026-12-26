// @effect-diagnostics globalFetch:off
import { buildChatClientMessageId } from "../../outbox/chatClientMessageId.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { readWritten } from "../../outbox/writtenContent.ts";
import { findChatThreadRoot } from "../../store/chatThreadRoot.ts";
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { SLACK_OUTAGE_CODES, SLACK_SIGNED_OUT_CODES } from "../chatProblem.ts";
import { classifyChatSendError, classifyChatSendStatus } from "../chatSendFailure.ts";
import {
  asString,
  isSlackWorkspaceId,
  isTrustedSlackUrl,
  resolveSlackTeamScope,
  SLACK_TEAM_SCOPE_RETRY_CODES,
  type SlackApiDeps,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { getUnlockedSlackSession, readMissingSlackSessionProblem } from "./slackSessionReader.ts";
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

function validateSlackTarget(
  store: StoreDb,
  row: ClaimedOutboxRow,
):
  | {
      readonly ok: true;
      readonly externalId: string;
      readonly threadTs?: string | undefined;
      readonly content: SlackContent;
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
  const content = resolveContent(row);
  if (content.text.length === 0) return { ok: false, reason: "error:empty_message_body" };
  const meta = parseJsonSafe<Record<string, unknown>>(container.meta_json, {});
  const rawTeamId =
    typeof meta["workspaceTeamId"] === "string" ? meta["workspaceTeamId"].trim() : "";
  const workspaceTeamId = isSlackWorkspaceId(rawTeamId) ? rawTeamId : undefined;
  return {
    ok: true,
    externalId: container.external_id,
    threadTs,
    content,
    workspaceTeamId,
  };
}

/** Slack may have stored the message when it answers with an outage or without a reason. */
function classifySlackSendCode(slackCode: string): OutboxDeliveryOutcome {
  if (slackCode.length === 0 || SLACK_OUTAGE_CODES.has(slackCode)) {
    return { status: "uncertain", reason: slackCode || "slack_api_error" };
  }
  if (SLACK_SIGNED_OUT_CODES.has(slackCode)) {
    return { status: "failed", reason: "error:signed_out" };
  }
  const code = slackCode === "ratelimited" ? "rate_limited" : slackCode;
  return { status: "failed", reason: `error:${code}` };
}

async function parseSlackPostResponse(response: Response): Promise<OutboxDeliveryOutcome> {
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    return { status: "failed", reason: "error:slack_redirect_refused" };
  }
  if (!response.ok) return classifyChatSendStatus(response.status);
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
  row: ClaimedOutboxRow,
  deps?: SlackSendDeps,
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
  try {
    return await postSlackMessageDirect(
      session,
      {
        channelId: target.externalId,
        content: target.content,
        clientMessageId: buildChatClientMessageId("slack", row.id),
        threadTs: target.threadTs,
        workspaceTeamId: target.workspaceTeamId,
      },
      deps,
    );
  } catch (err) {
    return classifyChatSendError(err);
  }
}
