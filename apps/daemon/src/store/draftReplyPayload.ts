// @effect-diagnostics nodeBuiltinImport:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import type { WrittenText } from "@airdust/contracts";
import { requireMailAddresses, withoutAddresses } from "@airdust/shared/mailAddresses";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";
import { joinWritten, readPlainText } from "@airdust/shared/writtenText";

import { readMailByMessageId } from "../adapters/mail/mailFolderEnvelope.ts";
import {
  shownFolderIdOfStored,
  shownFolderMessageId,
  type StoredMailIdentity,
} from "../adapters/mail/mailIdentity.ts";
import { inGeneration, readCurrentGeneration } from "../adapters/mail/mailIndexGeneration.ts";
import { makeThreadAndInboxIds } from "../adapters/mail/mailSyncHelpers.ts";
import { isKnownCorrespondent } from "../outbox/agentSendPolicy.ts";
import { saveQuote } from "../outbox/originalMail.ts";
import type { DraftReplyLink } from "./AgentReplyDraft.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export interface EditableDraftRow {
  readonly id: string;
  readonly agent_id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly closing_text: string;
  readonly closing_written_json: string | null;
  readonly with_signature: number | null;
  readonly claims_json: string;
  readonly to_json: string;
}

export interface ApprovableDraftRow {
  readonly id: string;
  readonly inbox_id: string;
  readonly kind: string;
  readonly account_id: string;
  readonly account_address: string;
  readonly subject: string;
  readonly draft_ref: string;
  readonly channel_id: string | null;
  readonly channel_name: string | null;
  readonly to_json: string;
  readonly cc_json: string;
  readonly body_paragraphs_json: string;
  readonly closing_text: string;
  readonly closing_written_json: string | null;
  readonly claims_json: string;
  readonly attachments_json: string;
  readonly reply_json: string | null;
  readonly state: string;
  readonly inbox_state: string | null;
  readonly inbox_thread_id: string | null;
  readonly is_agent_revoked: number;
}

/** Validates that a mail draft has at least one valid To recipient and valid Cc addresses. */
export function assertDraftRecipients(row: ApprovableDraftRow): void {
  const readAddresses = (json: string) => {
    const entries = parseJsonSafe<Array<{ readonly email: string }>>(json, []);
    return requireMailAddresses(entries.map(({ email }) => email).join(", "));
  };
  if (readAddresses(row.to_json).length === 0) throw new Error("Add at least one recipient");
  readAddresses(row.cc_json);
}

/** Builds the base outbox payload snapshot for an approved agent draft. */
export function approvedDraftPayload(row: ApprovableDraftRow, inboxId: string) {
  const domain = row.account_address.includes("@")
    ? row.account_address.split("@")[1]?.replace(/[^a-zA-Z0-9.-]/g, "") || "airdust.local"
    : "airdust.local";
  const messageId =
    row.kind === "mail" ? `<airdust-${NodeCrypto.randomUUID()}@${domain}>` : undefined;
  return {
    draftId: row.id,
    kind: row.kind,
    inboxId,
    subject: row.subject,
    messageId,
    channelId: row.channel_id ?? undefined,
    channelName: row.channel_name ?? undefined,
    toJson: row.to_json,
    ccJson: row.cc_json,
    bodyParagraphsJson: row.body_paragraphs_json,
    closingText: row.closing_text,
    attachmentsJson: row.attachments_json,
  };
}

function assertAllowedRecipient(store: StoreDb, row: EditableDraftRow, address: string): void {
  if (row.kind !== "mail" || row.agent_id === "local-user") return;
  const conn = sqlGet<{ readonly send_policy: string }>(
    store.db,
    `SELECT send_policy FROM connections WHERE id = ?`,
    row.agent_id,
  );
  if ((conn?.send_policy ?? "known-only") !== "known-only") return;
  if (!isKnownCorrespondent(store, row.account_id, address)) {
    throw new Error("A connection can only write to people you had mail with before.");
  }
}

/** Applies a To-recipient removal or addition to a pending agent draft, checking send policy. */
export function patchDraftRecipients(
  store: StoreDb,
  row: EditableDraftRow,
  removeToEmail?: string,
  addToRecipient?: { readonly name: string; readonly email: string },
): string {
  let toList = parseJsonSafe<
    Array<{
      readonly name: string;
      readonly email: string;
      readonly initials: string;
      readonly tint: string;
      readonly knownCorrespondent: boolean;
    }>
  >(row.to_json, []);
  if (removeToEmail !== undefined) {
    toList = toList.filter((r) => r.email !== removeToEmail);
  }
  if (addToRecipient !== undefined) {
    const added = requireMailAddresses(addToRecipient.email);
    if (added.length === 0) throw new Error("Add at least one recipient");
    const present = toList.map((r) => r.email);
    for (const { name, address } of withoutAddresses(added, present)) {
      assertAllowedRecipient(store, row, address);
      const shownName = name || address;
      const initials = shownName.slice(0, 2).toUpperCase();
      toList.push({
        name: shownName,
        email: address,
        initials,
        tint: "b",
        knownCorrespondent: true,
      });
    }
  }
  return JSON.stringify(toList);
}

/** Combines agent paragraphs with formatted closing text for chat transports. */
export function buildChatDraftWritten(
  bodyParagraphsJson: string,
  closingWritten: WrittenText | undefined,
): WrittenText | undefined {
  if (closingWritten === undefined) return undefined;
  const paragraphs = parseJsonSafe<Array<string>>(bodyParagraphsJson, []);
  return joinWritten([
    ...(paragraphs.length > 0 ? [readPlainText(paragraphs.join("\n\n"))] : []),
    closingWritten,
  ]);
}

function findAnsweredEnvelope(accountId: string, reply: DraftReplyLink) {
  if (reply.inReplyTo === undefined) return undefined;
  const matches = readMailByMessageId(reply.inReplyTo).filter((env) => env.accountId === accountId);
  return (
    matches.find((env) => isSameShownMessage(shownFolderMessageId(env), reply.answeredItemId)) ??
    matches[0]
  );
}

function resolveCurrentThreadId(
  store: StoreDb,
  accountId: string,
  reply: DraftReplyLink,
): string | undefined {
  if (reply.inReplyTo !== undefined) {
    const stored = sqlAll<StoredMailIdentity & { readonly thread_id: string }>(
      store.db,
      `SELECT thread_id, external_id, account_id, global_key, sender_email, created_at FROM items
       WHERE source = 'mail' AND account_id = ? AND global_key = ?
       ORDER BY created_at DESC`,
      accountId,
      reply.inReplyTo,
    );
    const answered =
      stored.find((mail) =>
        isSameShownMessage(shownFolderIdOfStored(mail), reply.answeredItemId),
      ) ?? stored[0];
    if (answered !== undefined) return answered.thread_id;
  }
  const env = findAnsweredEnvelope(accountId, reply);
  if (env !== undefined) {
    return makeThreadAndInboxIds(inGeneration(env, readCurrentGeneration(store)), false).threadId;
  }
  return reply.threadId;
}

/** Quotes the answered mail, also when Apple Mail gave it another number since the draft. */
function saveAnsweredQuote(store: StoreDb, reply: DraftReplyLink) {
  const { answeredItemId, inReplyTo } = reply;
  const dataDir = NodePath.dirname(store.dbPath);
  const quote = saveQuote(store, dataDir, answeredItemId);
  if (quote !== undefined || inReplyTo === undefined) return quote;
  const copyIds = readMailByMessageId(inReplyTo)
    .map(shownFolderMessageId)
    .filter((id) => isSameShownMessage(id, answeredItemId));
  for (const id of copyIds) {
    const copyQuote = saveQuote(store, dataDir, id);
    if (copyQuote !== undefined) return copyQuote;
  }
  return undefined;
}

/** What makes an approved draft go out as a reply, below the mail it answers. */
export function buildDraftReplyPayload(
  store: StoreDb,
  accountId: string,
  replyJson: string | null,
  inboxThreadId: string | null,
) {
  const reply = parseJsonSafe<DraftReplyLink | undefined>(replyJson, undefined);
  const threadId =
    reply !== undefined
      ? (resolveCurrentThreadId(store, accountId, reply) ?? inboxThreadId ?? undefined)
      : (inboxThreadId ?? undefined);
  if (reply === undefined) return { payload: threadId === undefined ? {} : { threadId }, reply };
  return {
    payload: {
      threadId,
      answeredItemId: reply.answeredItemId,
      inReplyTo: reply.inReplyTo,
      references: reply.references,
      original: saveAnsweredQuote(store, reply),
    },
    reply,
  };
}

/** Finds the mail conversation inbox item (or archived folder copy) an approved draft answers. */
export function findMailConversationInboxId(
  store: StoreDb,
  accountId: string,
  threadId: string | undefined,
  reply?: DraftReplyLink,
): string | undefined {
  if (threadId !== undefined) {
    const mailRow = sqlGet<{ readonly id: string }>(
      store.db,
      `SELECT id FROM inbox_items
       WHERE kind = 'mail' AND account_id = ? AND thread_id = ? AND state != 'deleted'
       ORDER BY CASE WHEN state = 'open' THEN 0 ELSE 1 END, arrived_at DESC
       LIMIT 1`,
      accountId,
      threadId,
    );
    if (mailRow !== undefined) return mailRow.id;
  }
  const env = reply === undefined ? undefined : findAnsweredEnvelope(accountId, reply);
  return env === undefined ? undefined : shownFolderMessageId(env);
}
