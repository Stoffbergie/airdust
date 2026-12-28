// @effect-diagnostics globalFetch:off globalDate:off
import type { WrittenText } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writtenText";

import { buildChatClientMessageId } from "../../outbox/chatClientMessageId.ts";
import type {
  ChatOutboxMessage,
  ClaimedOutboxRow,
  OutboxDeliveryOutcome,
} from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { readWritten } from "../../outbox/writtenContent.ts";
import { findChatThreadRoot } from "../../store/chatThreadRoot.ts";
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import { isThreadedByQuotes } from "../../store/quotedThreads.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { classifyChatProblem } from "../chatProblem.ts";
import {
  classifyChatSendError,
  classifyChatSendStatus,
  classifyUnsentError,
} from "../chatSendFailure.ts";
import { asString } from "../jsonValue.ts";
import {
  ensureTeamsSession,
  TEAMS_USER_AGENT,
  type TeamsApiDeps,
  type TeamsAuthSession,
} from "./teamsApi.ts";
import { pinnedTeamsFetch } from "./teamsHttp.ts";
import { isTeamsPicture, uploadTeamsPictures } from "./teamsPictures.ts";
import { toTeamsContent } from "./teamsWritten.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";
import { isTeamsSessionUnlocked } from "./tokenStore.ts";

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

/** Names the thread a message is for. A chat whose threads are made of quotes has none in Teams. */
function readThreadId(store: StoreDb, channelId: string, payload: Record<string, unknown>): string {
  return isThreadedByQuotes(store.db, channelId) ? "" : asString(payload["parentId"]);
}

function validateTeamsTarget(
  store: StoreDb,
  row: ChatOutboxMessage,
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
  const parentId = readThreadId(store, channelId, row.payload);
  const parentExternalId =
    parentId.length > 0 ? findChatThreadRoot(store, { channelId, accountId, parentId }) : undefined;
  if (parentId.length > 0 && parentExternalId === undefined) {
    return { ok: false, reason: "error:parent_channel_mismatch" };
  }
  const bodyText = resolveChatBody(row);
  if (bodyText.length === 0 && row.files === undefined)
    return { ok: false, reason: "error:empty_message_body" };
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
    readonly pictures: { readonly ids: ReadonlyArray<string>; readonly html: string };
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
        content: `${content}${args.pictures.html}`,
        messagetype: "RichText/Html",
        contenttype: "RichText/Html",
        amsreferences: args.pictures.ids,
        clientmessageid: args.clientMessageId,
        imdisplayname: session.displayName,
        properties: {
          importance: "",
          ...(mentions.length > 0 && { mentions: JSON.stringify(mentions) }),
        },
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

/** Nobody sees a picture before a message names it, so a failure here never leaves a message. */
function describeUploadFailure(err: unknown): OutboxDeliveryOutcome {
  const outcome = classifyChatSendError(err);
  if (outcome.status === "failed") return outcome;
  const problem = classifyChatProblem(err);
  const isAboutAccount = problem === "signed_out" || problem === "rate_limited";
  return { status: "failed", reason: `error:${isAboutAccount ? problem : "upload_failed"}` };
}

/**
 * Outbound Microsoft Teams send adapter — lint-restricted to `outboxDispatcher.ts` only. Enforces
 * per-tenant account ownership and pinned HTTPS Teams endpoints with no redirects.
 */
export async function sendTeamsOutboxRow(
  store: StoreDb,
  row: ChatOutboxMessage,
  findRefusal: SendCheck,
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
  const files = row.files ?? [];
  if (!files.every(isTeamsPicture)) return { status: "failed", reason: "error:only_pictures" };
  let session: TeamsAuthSession;
  try {
    session = await ensureTeamsSession(identity.tenantId, identity.oid, deps);
  } catch (err) {
    return classifyUnsentError(err);
  }
  let pictures: Awaited<ReturnType<typeof uploadTeamsPictures>>;
  try {
    pictures = await uploadTeamsPictures(session, target.externalId, files, deps);
  } catch (err) {
    return describeUploadFailure(err);
  }
  const refusal = findRefusal();
  if (refusal !== undefined) return { status: "failed", reason: refusal };
  try {
    return await postTeamsMessageDirect(
      pictures.session,
      {
        conversationId: target.externalId,
        written: target.written,
        pictures,
        rootMessageId: target.parentExternalId,
        clientMessageId: buildChatClientMessageId("teams", row.id),
      },
      deps,
    );
  } catch (err) {
    return classifyChatSendError(err);
  }
}
