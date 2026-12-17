// @effect-diagnostics globalFetch:off
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { isTrustedSlackUrl, type SlackApiDeps, type SlackWorkspaceSession } from "./slackApi.ts";
import { getUnlockedSlackSession } from "./slackSessionReader.ts";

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

function resolveThreadTs(
  store: StoreDb,
  channelId: string,
  accountId: string,
  parentId: unknown,
): { readonly ok: true; readonly threadTs?: string | undefined } | { readonly ok: false } {
  if (typeof parentId !== "string" || parentId.trim().length === 0) {
    return { ok: true };
  }
  const parent = sqlGet<{
    readonly external_id: string;
    readonly container_id: string | null;
    readonly account_id: string;
  }>(
    store.db,
    `SELECT external_id, container_id, account_id FROM items WHERE id = ?`,
    parentId.trim(),
  );
  if (
    parent === undefined ||
    parent.container_id !== channelId ||
    parent.account_id !== accountId
  ) {
    return { ok: false };
  }
  return { ok: true, threadTs: parent.external_id };
}

function hasSlackAttachments(payload: Record<string, unknown>): boolean {
  return (
    Array.isArray(payload["attachmentNames"]) &&
    payload["attachmentNames"].some((n) => typeof n === "string" && n.trim().length > 0)
  );
}

function validateSlackTarget(
  store: StoreDb,
  row: ClaimedOutboxRow,
):
  | {
      readonly ok: true;
      readonly externalId: string;
      readonly threadTs?: string | undefined;
      readonly text: string;
    }
  | { readonly ok: false; readonly reason: string } {
  const channelId = typeof row.payload["channelId"] === "string" ? row.payload["channelId"] : "";
  if (channelId.length === 0) return { ok: false, reason: "error:missing_channel_id" };
  const container = sqlGet<{
    readonly account_id: string;
    readonly source: string;
    readonly external_id: string;
  }>(store.db, `SELECT account_id, source, external_id FROM containers WHERE id = ?`, channelId);
  if (
    container === undefined ||
    container.source !== "slack" ||
    container.account_id !== row.accountId
  ) {
    return { ok: false, reason: "error:channel_account_mismatch" };
  }
  const threadCheck = resolveThreadTs(store, channelId, row.accountId, row.payload["parentId"]);
  if (!threadCheck.ok) return { ok: false, reason: "error:parent_channel_mismatch" };
  const text = resolveChatBody(row);
  if (text.length === 0) return { ok: false, reason: "error:empty_message_body" };
  return { ok: true, externalId: container.external_id, threadTs: threadCheck.threadTs, text };
}

function classifySlackHttpStatus(status: number): OutboxDeliveryOutcome {
  const definiteReject = status >= 400 && status < 500 && status !== 408 && status !== 429;
  const reason = `slack_http_${String(status)}`;
  return definiteReject
    ? { status: "failed", reason: `error:${reason}` }
    : { status: "uncertain", reason };
}

async function parseSlackPostResponse(response: Response): Promise<OutboxDeliveryOutcome> {
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    return { status: "failed", reason: "error:slack_redirect_refused" };
  }
  if (!response.ok) return classifySlackHttpStatus(response.status);
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (data["ok"] !== true) {
    const rawErr = typeof data["error"] === "string" ? data["error"].trim() : "";
    return { status: "failed", reason: `error:${rawErr || "slack_api_error"}` };
  }
  const ts = typeof data["ts"] === "string" ? data["ts"].trim() : "";
  return ts.length > 0
    ? { status: "confirmed", providerRef: `slack:${ts}` }
    : { status: "uncertain", reason: "slack_missing_ts" };
}

async function postSlackMessageDirect(
  session: SlackWorkspaceSession,
  args: {
    readonly channelId: string;
    readonly text: string;
    readonly threadTs?: string | undefined;
  },
  deps?: SlackApiDeps,
): Promise<OutboxDeliveryOutcome> {
  if (!isTrustedSlackUrl(SLACK_POST_URL)) {
    return { status: "failed", reason: "error:untrusted_slack_url" };
  }
  const params: Record<string, string> = { channel: args.channelId, text: args.text };
  if (args.threadTs !== undefined && args.threadTs.length > 0) {
    params["thread_ts"] = args.threadTs;
  }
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

/**
 * Outbound Slack send adapter — lint-restricted to `outboxDispatcher.ts` only. Enforces
 * per-workspace account ownership and pinned HTTPS Slack API with no redirects.
 */
export async function sendSlackOutboxRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  deps?: SlackApiDeps,
): Promise<OutboxDeliveryOutcome> {
  if (hasSlackAttachments(row.payload)) {
    return { status: "failed", reason: "error:attachments_unsupported" };
  }
  const session = getUnlockedSlackSession(row.accountId);
  if (session === undefined) return { status: "failed", reason: "error:slack_session_locked" };
  const target = validateSlackTarget(store, row);
  if (!target.ok) return { status: "failed", reason: target.reason };
  try {
    return await postSlackMessageDirect(
      session,
      { channelId: target.externalId, text: target.text, threadTs: target.threadTs },
      deps,
    );
  } catch (err) {
    return {
      status: "uncertain",
      reason: err instanceof Error ? err.message : "slack_send_failed",
    };
  }
}
