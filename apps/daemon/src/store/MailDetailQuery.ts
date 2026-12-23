// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AttachmentView,
  AvatarTint,
  MailThreadDetail,
  MailThreadMessage,
} from "@airdust/contracts";

import {
  type FolderEnvelopeDetailRow,
  readMailFolderEnvelopeById,
} from "../adapters/mail/mailFolderEnvelope.ts";
import { shownMessageId, type StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { hydrateMailBodyFromEmlx, hydrateStoredMailBody } from "./MailBodyHydrator.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

interface RawMailItemRow extends StoredMailIdentity {
  readonly rowid: number;
  readonly id: string;
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly sender_avatar_url: string | null;
  readonly subject: string;
  readonly snippet: string;
  readonly body_state: number;
  readonly body_ref: string | null;
  readonly flags_mask: number;
}

function queryItemAttachments(db: DatabaseSync, itemId: string): Array<AttachmentView> {
  const attRows = sqlAll<{
    readonly id: string;
    readonly filename: string;
    readonly mime_type: string;
    readonly size_bytes: number;
    readonly is_inline: number;
    readonly is_downloaded: number;
    readonly preview_pages: number | null;
    readonly preview_title: string | null;
  }>(
    db,
    `SELECT id, filename, mime_type, size_bytes, is_inline, is_downloaded, preview_pages, preview_title
     FROM attachments WHERE item_id = ?`,
    itemId,
  );
  return attRows.map((a) => ({
    id: a.id,
    name: a.filename,
    mimeType: a.mime_type,
    sizeBytes: a.size_bytes,
    sizeLabel: formatBytesLabel(a.size_bytes),
    isInline: a.is_inline === 1,
    isDownloaded: a.is_downloaded === 1,
    previewPages: a.preview_pages ?? undefined,
    previewTitle: a.preview_title ?? undefined,
  }));
}

/** What the message file carries now, or what was stored about it when there is no file. */
function resolveAttachments(
  db: DatabaseSync,
  row: RawMailItemRow,
  parsed: ReadonlyArray<AttachmentView> | undefined,
): Array<AttachmentView> {
  const stored = queryItemAttachments(db, row.id).filter((att) => !att.isInline);
  if (parsed === undefined) return stored;
  const storedById = new Map(stored.map((att) => [att.id, att]));
  return parsed.map((att) => {
    const known = storedById.get(`att-${row.external_id}-${att.id}`);
    if (known?.previewPages === undefined) return att;
    return { ...known, isDownloaded: att.isDownloaded };
  });
}

function formatMessageTime(createdAt: number): string {
  const d = new Date(createdAt);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Whether a message file lies in the folder Apple Mail keeps for this account. */
function isFileOfAccount(bodyRef: string, accountId: string): boolean {
  const accountFolder = accountId.replace(/^mail:(?:uuid:)?/, "");
  return bodyRef.toLowerCase().includes(`/${accountFolder.toLowerCase()}/`);
}

function resolveStoredOrDiskBody(db: DatabaseSync, row: RawMailItemRow, fallbackTo: string) {
  if (row.body_state === 1 && row.body_ref === null && /^\d+$/.test(row.external_id)) {
    const hasBlob =
      sqlGet<{ readonly ok: number }>(
        db,
        `SELECT 1 AS ok FROM item_blobs WHERE item_rowid = ?`,
        row.rowid,
      ) !== undefined;
    if (!hasBlob) {
      const env = readMailFolderEnvelopeById(Number(row.external_id));
      if (env?.emlxPath !== undefined && env.accountId === row.account_id) {
        return hydrateMailBodyFromEmlx(env.emlxPath, row.snippet, fallbackTo);
      }
    }
  }
  const isForeignFile = row.body_ref !== null && !isFileOfAccount(row.body_ref, row.account_id);
  return hydrateStoredMailBody(db, isForeignFile ? { ...row, body_ref: null } : row, fallbackTo);
}

function mapMailMessage(
  db: DatabaseSync,
  row: RawMailItemRow,
  fallbackTo: string,
): MailThreadMessage {
  const body = resolveStoredOrDiskBody(db, row, fallbackTo);
  const attachments = resolveAttachments(db, row, body.parsedAttachments);
  const allRecip = [...body.toList, ...body.ccList].map((r) => r.split("<")[0]?.trim() || r);
  return {
    id: shownMessageId(row),
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    recipientsSummary: `to ${allRecip.join(", ")}`,
    toList: body.toList,
    ccList: body.ccList,
    time: formatMessageTime(row.created_at),
    createdAt: row.created_at,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    snippet: row.snippet,
    bodyParagraphs: body.paragraphs,
    bodyHtml: body.bodyHtml,
    quotedText: body.quotedText,
    isSelf: (row.flags_mask & 8) !== 0,
    isPartial: body.isPartial,
    attachments,
  };
}

function formatOutboxStatusLabel(state: string): string {
  if (state === "pending_undo") return "Queued to send";
  if (state === "dispatching") return "Sending…";
  if (state === "confirmed") return "Sent";
  if (state === "failed") return "Send failed";
  if (state === "uncertain") return "Delivery unconfirmed";
  return "Staged (no-send)";
}

function queryStagedMailReplies(db: DatabaseSync, inboxId: string) {
  const stagedRows = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly account_address: string;
    readonly state: string;
    readonly payload_json: string;
  }>(
    db,
    `SELECT id, account_id, account_address, state, payload_json FROM outbox
     WHERE kind = 'mail_reply' AND state != 'cancelled' AND payload_json LIKE ?
     ORDER BY created_at ASC`,
    `%"inboxId":"${inboxId}"%`,
  );
  return stagedRows.map((r) => {
    const parsed = parseJsonSafe<{ readonly body?: string; readonly recipients?: string }>(
      r.payload_json,
      {},
    );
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
      body: parsed.body ?? "",
      account: r.account_address,
      recipients: parsed.recipients,
      stagedNoSend: r.state === "staged_no_send",
      outboxState: r.state,
    };
  });
}

function resolveFolderBody(env: FolderEnvelopeDetailRow, fallbackTo: string) {
  if (env.emlxPath !== undefined) {
    return hydrateMailBodyFromEmlx(env.emlxPath, env.summary, fallbackTo);
  }
  return {
    paragraphs: [env.summary || "(message body not downloaded)"],
    bodyHtml: undefined,
    toList: [fallbackTo],
    ccList: [],
    isPartial: true,
    quotedText: undefined,
    parsedAttachments: [],
  };
}

function queryFolderMessageDetail(
  db: DatabaseSync,
  inboxId: string,
  rowId: number,
): MailThreadDetail | undefined {
  const env = readMailFolderEnvelopeById(rowId);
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
  const body = resolveFolderBody(env, fallbackTo);
  const allRecip = [...body.toList, ...body.ccList].map((r) => r.split("<")[0]?.trim() || r);
  const meta = personMeta(env.senderEmail, env.senderName, false);
  return {
    inboxId,
    threadId: inboxId,
    handle: `airdust:mail/${inboxId}`,
    accountId: env.accountId,
    accountAddress: fallbackTo,
    accountSignature: account.signature_text,
    subject: env.subject,
    replyAllCount: Math.max(1, body.toList.length + body.ccList.length),
    messages: [
      {
        id: inboxId,
        senderName: env.senderName,
        senderEmail: env.senderEmail,
        recipientsSummary: `to ${allRecip.join(", ")}`,
        toList: body.toList,
        ccList: body.ccList,
        time: formatMessageTime(env.dateReceivedMs),
        createdAt: env.dateReceivedMs,
        initials: meta.initials,
        tint: meta.tint as AvatarTint,
        snippet: env.summary,
        bodyParagraphs: body.paragraphs,
        bodyHtml: body.bodyHtml,
        quotedText: body.quotedText,
        isSelf: false,
        isPartial: body.isPartial,
        attachments: [...(body.parsedAttachments ?? [])],
      },
    ],
    stagedReplies: queryStagedMailReplies(db, inboxId),
  };
}

/** Loads every stored message of one mail thread in one account, oldest first. */
export function queryMailThreadMessages(
  db: DatabaseSync,
  thread: { readonly threadId: string; readonly accountId: string; readonly fallbackTo: string },
): Array<MailThreadMessage> {
  return sqlAll<RawMailItemRow>(
    db,
    `SELECT rowid, id, external_id, account_id, global_key, sender_name, sender_email, sender_initials, sender_tint, sender_avatar_url,
            created_at, subject, snippet, body_state, body_ref, flags_mask
     FROM items WHERE thread_id = ? AND account_id = ? ORDER BY created_at ASC`,
    thread.threadId,
    thread.accountId,
  ).map((row) => mapMailMessage(db, row, thread.fallbackTo));
}

/** Lazily loads full email thread detail from `.emlx` files on disk or Zstd `item_blobs`. */
export function queryMailThreadDetail(
  db: DatabaseSync,
  inboxId: string,
): MailThreadDetail | undefined {
  const folderMatch = /^folder-row-(\d+)$/.exec(inboxId);
  if (folderMatch?.[1] !== undefined) {
    return queryFolderMessageDetail(db, inboxId, Number(folderMatch[1]));
  }
  const inbox = sqlGet<{
    readonly id: string;
    readonly account_id: string;
    readonly account_label: string;
    readonly thread_id: string;
    readonly title: string;
  }>(
    db,
    `SELECT id, account_id, account_label, thread_id, title FROM inbox_items WHERE id = ? AND kind = 'mail'`,
    inboxId,
  );
  if (inbox === undefined) return undefined;
  const account = sqlGet<{
    readonly address: string;
    readonly signature_text: string;
    readonly enabled: number;
  }>(db, `SELECT address, signature_text, enabled FROM accounts WHERE id = ?`, inbox.account_id);
  if (account !== undefined && account.enabled !== 1) return undefined;
  const fallbackTo = account?.address ?? inbox.account_label;
  const messages = queryMailThreadMessages(db, {
    threadId: inbox.thread_id,
    accountId: inbox.account_id,
    fallbackTo,
  });
  const lastMsg = messages[messages.length - 1];
  return {
    inboxId: inbox.id,
    threadId: inbox.thread_id,
    handle: `airdust:mail/${inbox.id}`,
    accountId: inbox.account_id,
    accountAddress: fallbackTo,
    accountSignature: account?.signature_text ?? "",
    subject: inbox.title,
    replyAllCount: Math.max(1, (lastMsg?.toList.length ?? 1) + (lastMsg?.ccList.length ?? 0)),
    messages,
    stagedReplies: queryStagedMailReplies(db, inboxId),
  };
}
