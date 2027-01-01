import type { WrittenText } from "@airdust/contracts";
import { requireMailAddresses } from "@airdust/shared/mail/mailAddresses";
import { joinWritten, readPlainText } from "@airdust/shared/writing/writtenText";

import { parseJsonSafe, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { CalendarPart } from "./calendar/mailCalendarPart.ts";
import { toReplySubject } from "./mail/replyContext.ts";
import {
  type FileToSend,
  hasUnsavedFiles,
  type OutgoingFile,
  parseOutgoingFiles,
  readOutgoingFiles,
} from "./outgoingFiles.ts";
import { readWritten } from "./writtenContent.ts";

/** Claimed outbox row handed to a transport outside the `BEGIN IMMEDIATE` transaction. */
export interface ClaimedOutboxRow {
  readonly id: string;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
}

/** A claimed row that takes the turn of its account by itself. */
export interface PacedOutboxRow extends ClaimedOutboxRow {
  /**
   * Waits for the turn of the account. Called right before the request that others see, as files
   * and sign-ins take a while. Returns why nothing may go out now.
   */
  readonly takeTurn?: (() => Promise<OutboxDeliveryOutcome | undefined>) | undefined;
}

/** A claimed chat message with the contents of its files, when it has any. */
export interface ChatOutboxMessage extends PacedOutboxRow {
  readonly files?: ReadonlyArray<FileToSend> | undefined;
}

/** Loads the files of a claimed chat message, or returns nothing when one of them is gone. */
export function readChatMessage(
  row: ClaimedOutboxRow,
  dataDir: string,
): ChatOutboxMessage | undefined {
  const files = parseOutgoingFiles(row.payload["attachments"]);
  if (files.length === 0) return row;
  try {
    return { ...row, files: readOutgoingFiles(dataDir, files) };
  } catch {
    return undefined;
  }
}

/** Terminal delivery status returned by mail or chat outbound send adapters. */
export type OutboxDeliveryOutcome =
  | {
      readonly status: "confirmed";
      readonly providerRef: string;
      /** When the app says it was sent, for one whose ids do not tell. */
      readonly sentAtMs?: number | undefined;
    }
  | {
      readonly status: "failed";
      readonly reason: string;
      /** How long the app asked to send nothing, when it got too much at once. */
      readonly retryAfterMs?: number | undefined;
    }
  | { readonly status: "uncertain"; readonly reason: string };

/** Normalized mail send fields derived from a claimed outbox row. */
export interface NormalizedMailPayload {
  readonly outboxId: string;
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc?: ReadonlyArray<string> | undefined;
  readonly bcc?: ReadonlyArray<string> | undefined;
  readonly subject: string;
  readonly bodyText: string;
  readonly written?: WrittenText | undefined;
  readonly messageId: string;
  readonly inReplyTo?: string | undefined;
  readonly references?: string | undefined;
  readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
  readonly original?: OutgoingFile | undefined;
  readonly quote?: OutgoingFile | undefined;
  readonly signature?: OutgoingFile | undefined;
  readonly calendar?: CalendarPart | undefined;
}

function payloadText(row: ClaimedOutboxRow, key: string): string {
  const value = row.payload[key];
  return typeof value === "string" ? value : "";
}

function payloadAddresses(row: ClaimedOutboxRow, key: string, fallback = ""): Array<string> {
  return requireMailAddresses(payloadText(row, key) || fallback).map((entry) => entry.address);
}

/** Rows staged up to 0.2.2 hold only `recipients`; the rest is read from the thread. */
function buildLegacyReplyPayload(
  store: StoreDb,
  row: ClaimedOutboxRow,
): Pick<NormalizedMailPayload, "to" | "subject" | "inReplyTo"> {
  const latest = sqlGet<{
    readonly sender_email: string;
    readonly subject: string;
    readonly global_key: string;
  }>(
    store.db,
    `SELECT i.sender_email, i.subject, i.global_key
     FROM inbox_items ii
     JOIN items i ON i.thread_id = ii.thread_id
     WHERE ii.id = ? AND i.source = 'mail'
     ORDER BY i.created_at DESC LIMIT 1`,
    payloadText(row, "inboxId"),
  );
  const messageId = latest?.global_key ?? "";
  return {
    to: payloadAddresses(row, "recipients", latest?.sender_email),
    subject: toReplySubject(latest?.subject ?? ""),
    inReplyTo: /^<global-\d+@airdust\.local>$/i.test(messageId) ? undefined : messageId,
  };
}

function buildMailReplyPayload(
  store: StoreDb,
  row: ClaimedOutboxRow,
): Pick<NormalizedMailPayload, "to" | "cc" | "bcc" | "subject" | "inReplyTo" | "references"> {
  if (typeof row.payload["to"] !== "string") return buildLegacyReplyPayload(store, row);
  return {
    to: payloadAddresses(row, "to"),
    cc: payloadAddresses(row, "cc"),
    bcc: payloadAddresses(row, "bcc"),
    subject: payloadText(row, "subject"),
    inReplyTo: payloadText(row, "inReplyTo") || undefined,
    references: payloadText(row, "references") || undefined,
  };
}

function buildApprovedMailDraftPayload(
  row: ClaimedOutboxRow,
  from: string,
  messageId: string,
): NormalizedMailPayload {
  const draftAddresses = (key: string): Array<string> => {
    const entries = parseJsonSafe<Array<{ readonly email: string }>>(payloadText(row, key), []);
    const list = entries.map(({ email }) => email).join(", ");
    return requireMailAddresses(list).map(({ address }) => address);
  };
  const paragraphs = parseJsonSafe<Array<string>>(
    typeof row.payload["bodyParagraphsJson"] === "string"
      ? row.payload["bodyParagraphsJson"]
      : "[]",
    [],
  );
  const closing = typeof row.payload["closingText"] === "string" ? row.payload["closingText"] : "";
  const bodyText = [...paragraphs, ...(closing.length > 0 ? [closing] : [])].join("\n\n");
  const closingWritten = readWritten(row.payload["closingWritten"]);
  const written =
    closingWritten === undefined
      ? readPlainText(bodyText)
      : joinWritten([
          ...(paragraphs.length > 0 ? [readPlainText(paragraphs.join("\n\n"))] : []),
          closingWritten,
        ]);
  return {
    outboxId: row.id,
    from,
    to: draftAddresses("toJson"),
    cc: draftAddresses("ccJson"),
    subject: typeof row.payload["subject"] === "string" ? row.payload["subject"] : "",
    bodyText,
    written,
    messageId,
    attachments: parseOutgoingFiles(parseJsonSafe(payloadText(row, "attachmentsJson"), [])),
    inReplyTo: payloadText(row, "inReplyTo") || undefined,
    references: payloadText(row, "references") || undefined,
    quote: parseOutgoingFiles([row.payload["original"]])[0],
    signature: parseOutgoingFiles([row.payload["signature"]])[0],
  };
}

function hasUnsupportedAttachments(row: ClaimedOutboxRow): boolean {
  if (row.kind === "mail_new") {
    return (
      Array.isArray(row.payload["attachmentNames"]) &&
      row.payload["attachmentNames"].some((name) => typeof name === "string" && name.length > 0)
    );
  }
  if (row.kind === "agent_draft_approve") {
    return hasUnsavedFiles(payloadText(row, "attachmentsJson"));
  }
  return false;
}

/** Builds a normalized mail send payload from a claimed outbox row. */
export function buildMailRequestFromOutbox(
  store: StoreDb,
  row: ClaimedOutboxRow,
): NormalizedMailPayload | { readonly error: string } {
  if (hasUnsupportedAttachments(row)) {
    return { error: "error:attachments_unsupported" };
  }
  const from = row.accountAddress.trim();
  const rawMsgId = row.payload["messageId"];
  const messageId =
    typeof rawMsgId === "string" && rawMsgId.length > 0
      ? rawMsgId
      : `<airdust-${row.id}@${from.split("@")[1] ?? "airdust.local"}>`;

  if (row.kind === "mail_new") {
    return {
      outboxId: row.id,
      from,
      to: payloadAddresses(row, "to"),
      cc: payloadAddresses(row, "cc"),
      bcc: payloadAddresses(row, "bcc"),
      subject: payloadText(row, "subject"),
      bodyText: payloadText(row, "body"),
      written: readWritten(row.payload["written"]),
      messageId,
      attachments: parseOutgoingFiles(row.payload["attachments"]),
      original: parseOutgoingFiles([row.payload["original"]])[0],
      signature: parseOutgoingFiles([row.payload["signature"]])[0],
    };
  }
  if (row.kind === "mail_reply") {
    return {
      outboxId: row.id,
      from,
      ...buildMailReplyPayload(store, row),
      bodyText: payloadText(row, "body"),
      written: readWritten(row.payload["written"]),
      messageId,
      attachments: parseOutgoingFiles(row.payload["attachments"]),
      quote: parseOutgoingFiles([row.payload["original"]])[0],
      signature: parseOutgoingFiles([row.payload["signature"]])[0],
    };
  }
  if (row.kind === "agent_draft_approve" && row.payload["kind"] === "mail") {
    return buildApprovedMailDraftPayload(row, from, messageId);
  }
  return { error: "error:unsupported_mail_kind" };
}
