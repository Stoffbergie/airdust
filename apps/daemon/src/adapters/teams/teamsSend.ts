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
import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { classifyChatSendError, classifyUnsentError } from "../chatSendFailure.ts";
import { asString } from "../jsonValue.ts";
import { ensureTeamsSession, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { readCompanyEmojiKeys } from "./teamsCompanyEmoji.ts";
import { isTeamsPicture, uploadTeamsPictures } from "./teamsPictures.ts";
import { postTeamsMessage } from "./teamsPost.ts";
import { findTeamsReplyPlace, type TeamsReplyQuote } from "./teamsReplyPlace.ts";
import { type SharedFiles, shareTeamsFiles } from "./teamsSharedFiles.ts";
import { describeUploadFailure } from "./teamsUploadFailure.ts";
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

function validateTeamsTarget(
  store: StoreDb,
  row: ChatOutboxMessage,
):
  | {
      readonly ok: true;
      readonly externalId: string;
      readonly parentExternalId?: string | undefined;
      readonly quote?: TeamsReplyQuote | undefined;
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
  const answersId = asString(row.payload["answersId"]);
  const quotesId = asString(row.payload["quotesId"]);
  const thread = { channelId, accountId, parentId };
  const place = findTeamsReplyPlace(store, thread, { answersId, quotesId });
  if (place === undefined) return { ok: false, reason: "error:parent_channel_mismatch" };
  const bodyText = resolveChatBody(row);
  if (bodyText.length === 0 && row.files === undefined)
    return { ok: false, reason: "error:empty_message_body" };
  return {
    ok: true,
    externalId: container.external_id,
    ...place,
    written: readWritten(row.payload["written"]) ?? readPlainText(bodyText),
  };
}

interface TeamsMessage {
  readonly row: ChatOutboxMessage;
  readonly target: Extract<ReturnType<typeof validateTeamsTarget>, { readonly ok: true }>;
  readonly findRefusal: SendCheck;
}

/** Uploads what goes with a message and posts it. Takes back the files of one that did not go. */
async function sendWithFiles(
  store: StoreDb,
  session: TeamsAuthSession,
  { row, target, findRefusal }: TeamsMessage,
  deps?: TeamsApiDeps,
): Promise<OutboxDeliveryOutcome> {
  const files = row.files ?? [];
  const { externalId: conversationId } = target;
  let pictures: Awaited<ReturnType<typeof uploadTeamsPictures>>;
  let shared: SharedFiles;
  try {
    pictures = await uploadTeamsPictures(
      session,
      conversationId,
      files.filter(isTeamsPicture),
      deps,
    );
    const others = files.filter((file) => !isTeamsPicture(file));
    shared = await shareTeamsFiles(pictures.session, conversationId, others, deps);
  } catch (err) {
    return describeUploadFailure(err);
  }
  const refusal = findRefusal();
  if (refusal !== undefined) {
    await shared.takeBack();
    return { status: "failed", reason: refusal };
  }
  const outcome = await postTeamsMessage(
    pictures.session,
    {
      conversationId,
      written: target.written,
      companyEmojiKeys: readCompanyEmojiKeys(store, row.accountId),
      quote: target.quote,
      pictures,
      fileCards: shared.cards,
      rootMessageId: target.parentExternalId,
      clientMessageId: buildChatClientMessageId("teams", row.id),
    },
    deps,
  ).catch(classifyChatSendError);
  if (outcome.status === "failed") await shared.takeBack();
  return outcome;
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
  let session: TeamsAuthSession;
  try {
    session = await ensureTeamsSession(identity.tenantId, identity.oid, deps);
  } catch (err) {
    return classifyUnsentError(err);
  }
  return sendWithFiles(store, session, { row, target, findRefusal }, deps);
}
