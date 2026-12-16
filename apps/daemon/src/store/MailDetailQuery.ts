// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AttachmentView,
  AvatarTint,
  MailThreadDetail,
  MailThreadMessage,
} from "@airdust/contracts";

import { readEmlxFile } from "../adapters/mail/emlxParser.ts";
import { htmlToParagraphs } from "../adapters/mail/htmlText.ts";
import { decodeLosslessBlob } from "./blobCodec.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

interface RawMailItemRow {
  readonly rowid: number;
  readonly id: string;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly sender_avatar_url: string | null;
  readonly created_at: number;
  readonly subject: string;
  readonly snippet: string;
  readonly body_state: number;
  readonly body_ref: string | null;
  readonly flags_mask: number;
}

interface HydratedMailBody {
  readonly paragraphs: Array<string>;
  readonly toList: Array<string>;
  readonly ccList: Array<string>;
  readonly isPartial: boolean;
  readonly quotedText: string | undefined;
}

function hydrateFromEmlx(
  bodyRef: string,
  fallbackSnippet: string,
  fallbackTo: string,
): HydratedMailBody {
  const parsed = readEmlxFile(bodyRef);
  if (parsed === undefined) {
    return {
      paragraphs: [fallbackSnippet],
      toList: [fallbackTo],
      ccList: [],
      isPartial: false,
      quotedText: undefined,
    };
  }
  const rawText =
    parsed.textBody.length > 0 ? parsed.textBody : htmlToParagraphs(parsed.htmlBody).join("\n\n");
  const parts = rawText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const nonQuoted = parts.filter((p) => !p.startsWith(">"));
  const quoted = parts.filter((p) => p.startsWith(">")).join("\n");
  return {
    paragraphs: nonQuoted.length > 0 ? nonQuoted : [fallbackSnippet],
    toList: parsed.to.length > 0 ? [...parsed.to] : [fallbackTo],
    ccList: [...parsed.cc],
    isPartial: parsed.isPartial,
    quotedText: quoted.length > 0 ? quoted : undefined,
  };
}

function hydrateMailBody(
  db: DatabaseSync,
  row: RawMailItemRow,
  fallbackTo: string,
): HydratedMailBody {
  if (row.body_state === 0 && row.body_ref !== null) {
    return hydrateFromEmlx(row.body_ref, row.snippet, fallbackTo);
  }
  if (row.body_state === 1) {
    const blob = sqlGet<{ readonly rich_codec: number; readonly rich_ir_blob: Uint8Array }>(
      db,
      `SELECT rich_codec, rich_ir_blob FROM item_blobs WHERE item_rowid = ?`,
      row.rowid,
    );
    if (blob !== undefined) {
      const decoded = decodeLosslessBlob(blob.rich_codec, blob.rich_ir_blob) as {
        readonly paragraphs?: ReadonlyArray<string>;
        readonly to?: ReadonlyArray<string>;
        readonly cc?: ReadonlyArray<string>;
        readonly quotedText?: string;
      };
      return {
        paragraphs:
          decoded.paragraphs !== undefined && decoded.paragraphs.length > 0
            ? [...decoded.paragraphs]
            : [row.snippet],
        toList: decoded.to !== undefined && decoded.to.length > 0 ? [...decoded.to] : [fallbackTo],
        ccList: decoded.cc !== undefined ? [...decoded.cc] : [],
        isPartial: false,
        quotedText: decoded.quotedText,
      };
    }
  }
  return {
    paragraphs: [row.snippet],
    toList: [fallbackTo],
    ccList: [],
    isPartial: false,
    quotedText: undefined,
  };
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

function mapMailMessage(
  db: DatabaseSync,
  row: RawMailItemRow,
  fallbackTo: string,
): MailThreadMessage {
  const body = hydrateMailBody(db, row, fallbackTo);
  const attachments = queryItemAttachments(db, row.id);
  const d = new Date(row.created_at);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const allRecip = [...body.toList, ...body.ccList].map((r) => r.split("<")[0]?.trim() || r);
  return {
    id: row.id,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    recipientsSummary: `to ${allRecip.join(", ")}`,
    toList: body.toList,
    ccList: body.ccList,
    time: `${hh}:${mm}`,
    createdAt: row.created_at,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    snippet: row.snippet,
    bodyParagraphs: body.paragraphs,
    quotedText: body.quotedText,
    isSelf: (row.flags_mask & 8) !== 0,
    isPartial: body.isPartial,
    attachments,
  };
}

function queryStagedMailReplies(db: DatabaseSync, inboxId: string) {
  const stagedRows = sqlAll<{
    readonly id: string;
    readonly account_address: string;
    readonly payload_json: string;
  }>(
    db,
    `SELECT id, account_address, payload_json FROM outbox
     WHERE kind = 'mail_reply' AND state != 'cancelled' AND payload_json LIKE ?
     ORDER BY created_at ASC`,
    `%"inboxId":"${inboxId}"%`,
  );
  return stagedRows.map((r) => {
    const parsed = parseJsonSafe<{ readonly body?: string; readonly recipients?: string }>(
      r.payload_json,
      {},
    );
    return {
      id: r.id,
      author: "You",
      time: "Staged (no-send)",
      body: parsed.body ?? "",
      account: r.account_address,
      recipients: parsed.recipients,
      stagedNoSend: true,
    };
  });
}

/** Lazily loads full email thread detail from `.emlx` files on disk or Zstd `item_blobs`. */
export function queryMailThreadDetail(
  db: DatabaseSync,
  inboxId: string,
): MailThreadDetail | undefined {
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
  if (inbox === undefined) {
    return undefined;
  }
  const account = sqlGet<{ readonly address: string; readonly signature_text: string }>(
    db,
    `SELECT address, signature_text FROM accounts WHERE id = ?`,
    inbox.account_id,
  );
  const fallbackTo = account?.address ?? inbox.account_label;
  const itemRows = sqlAll<RawMailItemRow>(
    db,
    `SELECT rowid, id, sender_name, sender_email, sender_initials, sender_tint, sender_avatar_url,
            created_at, subject, snippet, body_state, body_ref, flags_mask
     FROM items WHERE thread_id = ? AND account_id = ? ORDER BY created_at ASC`,
    inbox.thread_id,
    inbox.account_id,
  );
  const messages = itemRows.map((row) => mapMailMessage(db, row, fallbackTo));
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
