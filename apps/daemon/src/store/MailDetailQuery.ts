// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { MailThreadDetail, MailThreadMessage } from "@airdust/contracts";

import { readShownFolderMessage } from "../adapters/mail/mailFolderEnvelope.ts";
import { listFileNames } from "../outbox/outgoingFiles.ts";
import { mapLiveMessage, queryThreadMessage, queryThreadMessages } from "./MailThreadMessages.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

function formatOutboxStatusLabel(state: string): string {
  if (state === "pending_undo") return "Queued to send";
  if (state === "dispatching") return "Sending…";
  if (state === "confirmed") return "Sent";
  if (state === "failed") return "Send failed";
  if (state === "uncertain") return "Delivery unconfirmed";
  return "Not sent";
}

function queryStagedMailReplies(db: DatabaseSync, inboxId: string) {
  const stagedRows = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly account_address: string;
    readonly state: string;
    readonly provider_ref: string | null;
    readonly payload_json: string;
  }>(
    db,
    `SELECT id, account_id, account_address, state, provider_ref, payload_json FROM outbox
     WHERE kind = 'mail_reply' AND state != 'cancelled' AND payload_json LIKE ?
     ORDER BY created_at ASC`,
    `%"inboxId":"${inboxId}"%`,
  );
  return stagedRows.map((r) => {
    const parsed = parseJsonSafe<{
      readonly body?: string;
      readonly recipients?: string;
      readonly attachments?: unknown;
    }>(r.payload_json, {});
    const acc = sqlGet<{ readonly label: string; readonly display_name: string }>(
      db,
      `SELECT label, display_name FROM accounts WHERE id = ?`,
      r.account_id,
    );
    const author = acc?.label || acc?.display_name || r.account_address || "Me";
    return {
      id: r.id,
      author,
      time: formatOutboxStatusLabel(r.state),
      body: parsed.body || listFileNames(parsed),
      account: r.account_address,
      recipients: parsed.recipients,
      stagedNoSend: r.state === "staged_no_send",
      outboxState: r.state,
      reason: ["failed", "uncertain"].includes(r.state) ? (r.provider_ref ?? undefined) : undefined,
    };
  });
}

function queryFolderMessageDetail(
  db: DatabaseSync,
  inboxId: string,
  nowMs: number,
): MailThreadDetail | undefined {
  const env = readShownFolderMessage(inboxId);
  if (env === undefined) return undefined;
  const account = sqlGet<{
    readonly address: string;
    readonly label: string;
    readonly signature_text: string;
    readonly enabled: number;
  }>(
    db,
    `SELECT address, label, signature_text, enabled FROM accounts WHERE id = ?`,
    env.accountId,
  );
  if (account === undefined || account.enabled !== 1) return undefined;
  const fallbackTo = account.address || account.label || env.accountId;
  const message = mapLiveMessage({ db, fallbackTo, nowMs }, env);
  return {
    inboxId,
    threadId: inboxId,
    handle: `airdust:mail/${inboxId}`,
    accountId: env.accountId,
    accountAddress: fallbackTo,
    accountSignature: account.signature_text,
    subject: env.subject || "(no subject)",
    replyAllCount: Math.max(1, message.toList.length + message.ccList.length),
    messages: [message],
    stagedReplies: queryStagedMailReplies(db, inboxId),
  };
}

interface InboxThreadRow {
  readonly id: string;
  readonly account_id: string;
  readonly account_label: string;
  readonly thread_id: string;
  readonly title: string;
  readonly address: string | null;
  readonly signature_text: string | null;
}

function queryInboxThread(db: DatabaseSync, inboxId: string): InboxThreadRow | undefined {
  return sqlGet<InboxThreadRow>(
    db,
    `SELECT i.id, i.account_id, i.account_label, i.thread_id, i.title, a.address, a.signature_text
     FROM inbox_items i LEFT JOIN accounts a ON a.id = i.account_id
     WHERE i.id = ? AND i.kind = 'mail' AND coalesce(a.enabled, 1) = 1`,
    inboxId,
  );
}

/** Lazily loads full email thread detail from `.emlx` files on disk or Zstd `item_blobs`. */
export function queryMailThreadDetail(
  db: DatabaseSync,
  inboxId: string,
  nowMs = Date.now(),
): MailThreadDetail | undefined {
  if (inboxId.startsWith("folder-row-")) return queryFolderMessageDetail(db, inboxId, nowMs);
  const inbox = queryInboxThread(db, inboxId);
  if (inbox === undefined) return undefined;
  const fallbackTo = inbox.address ?? inbox.account_label;
  const messages = queryThreadMessages(
    { db, fallbackTo, nowMs },
    { threadId: inbox.thread_id, accountId: inbox.account_id },
  );
  const lastMsg = messages[messages.length - 1];
  return {
    inboxId: inbox.id,
    threadId: inbox.thread_id,
    handle: `airdust:mail/${inbox.id}`,
    accountId: inbox.account_id,
    accountAddress: fallbackTo,
    accountSignature: inbox.signature_text ?? "",
    subject: inbox.title,
    replyAllCount: Math.max(1, (lastMsg?.toList.length ?? 1) + (lastMsg?.ccList.length ?? 0)),
    messages,
    stagedReplies: queryStagedMailReplies(db, inboxId),
  };
}

/** Loads one message of a thread whose body the thread left out. */
export function queryMailThreadMessage(
  db: DatabaseSync,
  inboxId: string,
  messageId: string,
  nowMs: number,
): MailThreadMessage | undefined {
  const inbox = queryInboxThread(db, inboxId);
  if (inbox === undefined) return undefined;
  return queryThreadMessage(
    { db, fallbackTo: inbox.address ?? inbox.account_label, nowMs },
    { threadId: inbox.thread_id, accountId: inbox.account_id },
    messageId,
  );
}
