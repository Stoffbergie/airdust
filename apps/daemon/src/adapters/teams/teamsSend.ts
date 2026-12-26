// @effect-diagnostics globalFetch:off globalDate:off
import type { WrittenText } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writtenText";

import { buildChatClientMessageId } from "../../outbox/chatClientMessageId.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import { readWritten } from "../../outbox/writtenContent.ts";
import { findChatThreadRoot } from "../../store/chatThreadRoot.ts";
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { classifyChatProblem, didProviderAnswer, isConnectionLost } from "../chatProblem.ts";
import { classifyChatSendError, classifyChatSendStatus } from "../chatSendFailure.ts";
import { asString } from "../jsonValue.ts";
import {
  ensureTeamsSession,
  TEAMS_USER_AGENT,
  type TeamsApiDeps,
  type TeamsAuthSession,
} from "./teamsApi.ts";
import { pinnedTeamsFetch } from "./teamsHttp.ts";
import { toTeamsContent } from "./teamsWritten.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";
import { isTeamsSessionUnlocked } from "./tokenStore.ts";

const SQLITE_BUSY_OR_LOCKED = new Set([5, 6]);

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
      readonly written: WrittenText;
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
  const { accountId } = row;
  const parentId = asString(row.payload["parentId"]);
  const parentExternalId =
    parentId.length > 0 ? findChatThreadRoot(store, { channelId, accountId, parentId }) : undefined;
  if (parentId.length > 0 && parentExternalId === undefined) {
    return { ok: false, reason: "error:parent_channel_mismatch" };
  }
  const bodyText = resolveChatBody(row);
  if (bodyText.length === 0) return { ok: false, reason: "error:empty_message_body" };
  return {
    ok: true,
    externalId: container.external_id,
    parentExternalId,
    written: readWritten(row.payload["written"]) ?? readPlainText(bodyText),
  };
}

async function postTeamsMessageDirect(
  session: TeamsAuthSession,
  args: {
    readonly conversationId: string;
    readonly written: WrittenText;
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
  const { content, mentions } = toTeamsContent(args.written);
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
        content,
        messagetype: "RichText/Html",
        contenttype: "RichText/Html",
        amsreferences: [],
        clientmessageid: args.clientMessageId,
        imdisplayname: session.displayName,
        properties: { importance: "", ...(mentions.length > 0 && { mentions }) },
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

/** Teams is writing its sign-ins at this moment, so they can be read a little later. */
function isDatabaseBusy(err: unknown): boolean {
  if (!(err instanceof Error) || !("errcode" in err)) return false;
  return SQLITE_BUSY_OR_LOCKED.has(Number(err.errcode) & 0xff);
}

function describeSignInFailure(err: unknown): OutboxDeliveryOutcome {
  const problem = classifyChatProblem(err);
  if (problem !== "unreachable") return { status: "failed", reason: `error:${problem}` };
  const isTemporary = didProviderAnswer(err) || isConnectionLost(err) || isDatabaseBusy(err);
  return { status: "failed", reason: isTemporary ? "error:offline" : "error:sign_in_failed" };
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
  if (!isTeamsSessionUnlocked()) return { status: "failed", reason: "error:signed_out" };
  let session: TeamsAuthSession;
  try {
    session = await ensureTeamsSession(identity.tenantId, identity.oid, deps);
  } catch (err) {
    return describeSignInFailure(err);
  }
  if (!store.allowSend) return { status: "failed", reason: "error:sending_off" };
  try {
    return await postTeamsMessageDirect(
      session,
      {
        conversationId: target.externalId,
        written: target.written,
        rootMessageId: target.parentExternalId,
        clientMessageId: buildChatClientMessageId("teams", row.id),
      },
      deps,
    );
  } catch (err) {
    return classifyChatSendError(err);
  }
}
