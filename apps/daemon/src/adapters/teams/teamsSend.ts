// @effect-diagnostics globalFetch:off globalDate:off
import { buildChatClientMessageId } from "../../outbox/chatClientMessageId.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { classifyChatProblem } from "../chatProblem.ts";
import { classifyChatSendError, classifyChatSendStatus } from "../chatSendFailure.ts";
import {
  ensureTeamsSession,
  TEAMS_USER_AGENT,
  type TeamsApiDeps,
  type TeamsAuthSession,
} from "./teamsApi.ts";
import { pinnedTeamsFetch } from "./teamsHttp.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";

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

function resolveParentExternalId(
  store: StoreDb,
  channelId: string,
  accountId: string,
  parentId: unknown,
): { readonly ok: true; readonly externalId?: string | undefined } | { readonly ok: false } {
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
  return { ok: true, externalId: parent.external_id };
}

function hasChatAttachments(payload: Record<string, unknown>): boolean {
  return (
    Array.isArray(payload["attachmentNames"]) &&
    payload["attachmentNames"].some((n) => typeof n === "string" && n.trim().length > 0)
  );
}

function validateTeamsTarget(
  store: StoreDb,
  row: ClaimedOutboxRow,
):
  | {
      readonly ok: true;
      readonly externalId: string;
      readonly parentExternalId?: string | undefined;
      readonly bodyText: string;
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
    container.source !== "teams" ||
    container.account_id !== row.accountId
  ) {
    return { ok: false, reason: "error:channel_account_mismatch" };
  }
  const parentCheck = resolveParentExternalId(
    store,
    channelId,
    row.accountId,
    row.payload["parentId"],
  );
  if (!parentCheck.ok) return { ok: false, reason: "error:parent_channel_mismatch" };
  const bodyText = resolveChatBody(row);
  if (bodyText.length === 0) return { ok: false, reason: "error:empty_message_body" };
  return {
    ok: true,
    externalId: container.external_id,
    parentExternalId: parentCheck.externalId,
    bodyText,
  };
}

function toTeamsHtml(text: string): string {
  const escaped = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll(/\r?\n/g, "<br>");
  return `<p>${escaped}</p>`;
}

async function postTeamsMessageDirect(
  session: TeamsAuthSession,
  args: {
    readonly conversationId: string;
    readonly bodyText: string;
    readonly rootMessageId?: string | undefined;
    readonly clientMessageId: string;
  },
  deps?: TeamsApiDeps,
): Promise<OutboxDeliveryOutcome> {
  const targetConv =
    args.rootMessageId !== undefined && args.rootMessageId.length > 0
      ? `${args.conversationId};messageid=${args.rootMessageId}`
      : args.conversationId;
  const url = `${session.chatService}/v1/users/ME/conversations/${encodeURIComponent(targetConv)}/messages`;
  const response = await pinnedTeamsFetch(
    url,
    {
      method: "POST",
      headers: {
        Authentication: `skypetoken=${session.skypeToken}`,
        "Content-Type": "application/json",
        "User-Agent": TEAMS_USER_AGENT,
      },
      body: JSON.stringify({
        content: toTeamsHtml(args.bodyText),
        messagetype: "RichText/Html",
        contenttype: "RichText/Html",
        amsreferences: [],
        clientmessageid: args.clientMessageId,
        imdisplayname: session.displayName,
        properties: { importance: "" },
      }),
    },
    deps?.fetchImpl ?? fetch,
  );
  if (!response.ok) return classifyChatSendStatus(response.status);
  const body = (await response.json()) as Record<string, unknown>;
  const arrival =
    typeof body["OriginalArrivalTime"] === "number"
      ? body["OriginalArrivalTime"]
      : (deps?.nowMs?.() ?? Date.now());
  return { status: "confirmed", providerRef: `teams:${String(arrival)}` };
}

function describeSignInFailure(err: unknown): OutboxDeliveryOutcome {
  const problem = classifyChatProblem(err);
  if (problem === "unreachable") return { status: "failed", reason: "error:offline" };
  return { status: "failed", reason: `error:${problem}` };
}

/**
 * Outbound Microsoft Teams send adapter — lint-restricted to `outboxDispatcher.ts` only. Enforces
 * per-tenant account ownership and pinned HTTPS Teams endpoints with no redirects.
 */
export async function sendTeamsOutboxRow(
  store: StoreDb,
  row: ClaimedOutboxRow,
  deps?: TeamsApiDeps,
): Promise<OutboxDeliveryOutcome> {
  if (hasChatAttachments(row.payload)) {
    return { status: "failed", reason: "error:attachments_unsupported" };
  }
  const identity = parseTeamsAccountId(row.accountId);
  if (identity === undefined) return { status: "failed", reason: "error:invalid_teams_account" };
  const target = validateTeamsTarget(store, row);
  if (!target.ok) return { status: "failed", reason: target.reason };
  let session: TeamsAuthSession;
  try {
    session = await ensureTeamsSession(identity.tenantId, identity.oid, deps);
  } catch (err) {
    return describeSignInFailure(err);
  }
  try {
    return await postTeamsMessageDirect(
      session,
      {
        conversationId: target.externalId,
        bodyText: target.bodyText,
        rootMessageId: target.parentExternalId,
        clientMessageId: buildChatClientMessageId("teams", row.id),
      },
      deps,
    );
  } catch (err) {
    return classifyChatSendError(err);
  }
}
