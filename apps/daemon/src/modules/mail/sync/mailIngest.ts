import { htmlToParagraphs } from "../../../formats/htmlText.ts";
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { getCalendarApp } from "../../appModules.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { moveCompletedMailLinks } from "../../reminders/store/storedReminderLinks.ts";
import { toMailFile } from "../reading/attachmentReader.ts";
import { type ParsedEmlxMessage, readEmlxFile } from "../reading/emlxParser.ts";
import { isAnotherMessage } from "../reading/storedMailFiles.ts";
import { isSameMessage, type StoredMailIdentity } from "../store/mailIdentity.ts";
import { makeThreadAndInboxIds, personMeta } from "./mailSyncHelpers.ts";

/** A message file that could be opened, and what it holds. */
export interface OpenedMailFile {
  readonly path: string;
  readonly message: ParsedEmlxMessage;
}

/** Everything one message needs on its way from Apple Mail's index into the store. */
export interface MailIngest {
  readonly env: MailEnvelopeRecord;
  readonly file: OpenedMailFile | undefined;
  readonly ownAddress: string | null;
  readonly isFixture: boolean;
}

/** The store's id for the Apple Mail message with this row id. */
export function mailItemId(rowId: number): string {
  return `mail-row-${String(rowId)}`;
}

/**
 * Opens a message's file. One that cannot be opened counts as missing, and an empty `body_ref` has
 * later syncs read it again once it can be.
 */
export function openMailFile(
  store: StoreDb,
  rowId: number,
  path: string | undefined,
): OpenedMailFile | undefined {
  if (path === undefined) return undefined;
  const message = readEmlxFile(path);
  if (message !== undefined) return { path, message };
  store.db
    .prepare(`UPDATE items SET body_ref = '' WHERE id = ? AND body_ref <> ''`)
    .run(mailItemId(rowId));
  return undefined;
}

/** The store's flag bits for a message: unread, flagged. */
export function mailFlagsMask(env: MailEnvelopeRecord): number {
  return (env.read ? 0 : 1) | (env.flagged ? 2 : 0);
}

function bodyTextOf(parsed: ParsedEmlxMessage | undefined, summary: string): string {
  if (parsed === undefined) return summary;
  if (parsed.textBody.length > 0) return parsed.textBody;
  return htmlToParagraphs(parsed.htmlBody).join("\n\n") || summary;
}

function previewOf(bodyText: string): string {
  const line = bodyText.slice(0, 1_000).replace(/\s+/g, " ").trim().slice(0, 200);
  return line.replace(/[\ud800-\udbff]$/, "");
}

function ingestAttachments(store: StoreDb, ingest: MailIngest, parsed: ParsedEmlxMessage): void {
  const { env, isFixture } = ingest;
  const { threadId } = makeThreadAndInboxIds(env, isFixture);
  for (const att of parsed.attachments) {
    const isFixturePdf = isFixture && att.mimeType.includes("pdf");
    store.db
      .prepare(
        `INSERT OR REPLACE INTO attachments(
           id, account_id, source, item_id, thread_id, filename, mime_type, size_bytes,
           is_inline, is_downloaded, preview_pages, preview_title, created_at
         ) VALUES (?, ?, 'mail', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        `att-${String(env.rowId)}-${att.partId}`,
        env.accountId,
        mailItemId(env.rowId),
        threadId,
        att.filename,
        att.mimeType,
        isFixture ? Math.max(att.sizeBytes, 1_843_200) : att.sizeBytes,
        att.isInline ? 1 : 0,
        att.isDownloaded ? 1 : 0,
        isFixturePdf ? 14 : null,
        isFixturePdf ? env.subject : null,
        env.dateReceivedMs,
      );
  }
}

/**
 * Stores who sent a message, unless the store says exactly that already. An address that several
 * accounts know is always stored again, because the row written last gives the name to suggest.
 */
function upsertSenderEndpoint(store: StoreDb, ingest: MailIngest): void {
  const { env, isFixture, ownAddress } = ingest;
  const meta = personMeta(env.senderEmail, env.senderName, isFixture);
  const address = env.senderEmail.toLowerCase();
  store.db
    .prepare(
      `INSERT OR REPLACE INTO identity_endpoints(
         account_id, source, subject_id, kind, value_norm, display_name, initials, tint, avatar_url, is_self, presence
       )
       SELECT :accountId, 'mail', :address, 'email', :address, :name, :initials, :tint, :avatar, :isSelf, 'unknown'
       WHERE NOT EXISTS (
           SELECT 1 FROM identity_endpoints
           WHERE account_id = :accountId AND source = 'mail' AND subject_id = :address
             AND display_name = :name AND initials = :initials AND tint = :tint
             AND avatar_url IS :avatar AND is_self = :isSelf)
         OR EXISTS (
           SELECT 1 FROM accounts a
           CROSS JOIN identity_endpoints e
             ON e.account_id = a.id AND e.source = 'mail' AND e.subject_id = :address
           WHERE a.source = 'mail' AND a.id <> :accountId)`,
    )
    .run({
      accountId: env.accountId,
      address,
      name: env.senderName,
      initials: meta.initials,
      tint: meta.tint,
      avatar: meta.avatar ?? null,
      isSelf: address === ownAddress ? 1 : 0,
    });
}

/**
 * Brings a stored message whose file is missing, or is another message's now, up to date with the
 * index, keeping the text and the attachments that were read from its own file. Returns whether the
 * store holds such a message.
 */
function updateWithoutFile(store: StoreDb, ingest: MailIngest): boolean {
  const { env, file, isFixture } = ingest;
  const itemId = mailItemId(env.rowId);
  const stored = sqlGet<StoredMailIdentity>(
    store.db,
    `SELECT external_id, account_id, global_key, sender_email, created_at
     FROM items WHERE id = ? AND body_ref IS NOT NULL AND body_ref IS NOT ?`,
    itemId,
    file?.path ?? null,
  );
  if (stored === undefined || !isSameMessage(stored, env)) return false;
  const { threadId } = makeThreadAndInboxIds(env, isFixture);
  store.db
    .prepare(
      `UPDATE items SET thread_id = ?, sender_name = ?, sender_email = ?, subject = ?,
         snippet = coalesce(nullif(?, ''), snippet), flags_mask = ? WHERE id = ?`,
    )
    .run(
      threadId,
      env.senderName,
      env.senderEmail,
      env.subject,
      env.summary,
      mailFlagsMask(env),
      itemId,
    );
  store.db.prepare(`UPDATE attachments SET thread_id = ? WHERE item_id = ?`).run(threadId, itemId);
  upsertSenderEndpoint(store, ingest);
  return true;
}

/** Stores one message with what its file holds, replacing whatever its row id held before. */
export function ingestMailMessage(store: StoreDb, ingest: MailIngest): void {
  const { env, isFixture } = ingest;
  moveCompletedMailLinks(store, mailItemId(env.rowId), env);
  const isOwnFile =
    ingest.file !== undefined && !isAnotherMessage(ingest.file.message, env.rfcMessageId);
  const ownFile = isOwnFile ? ingest.file : undefined;
  const parsed = ownFile?.message;
  if (parsed === undefined && updateWithoutFile(store, ingest)) return;
  const meta = personMeta(env.senderEmail, env.senderName, isFixture);
  const itemId = mailItemId(env.rowId);
  const bodyText = bodyTextOf(parsed, env.summary);
  store.deleteItem(itemId);
  upsertSenderEndpoint(store, ingest);
  store.upsertItem({
    id: itemId,
    accountId: env.accountId,
    source: "mail",
    kind: "mail",
    threadId: makeThreadAndInboxIds(env, isFixture).threadId,
    externalId: String(env.rowId),
    globalKey: env.rfcMessageId,
    senderSubjectId: env.senderEmail.toLowerCase(),
    senderName: env.senderName,
    senderEmail: env.senderEmail,
    senderInitials: meta.initials,
    senderTint: meta.tint,
    senderAvatarUrl: meta.avatar,
    createdAt: env.dateReceivedMs,
    subject: env.subject,
    snippet: env.summary || previewOf(bodyText),
    bodyText,
    flagsMask: mailFlagsMask(env),
    bodyState: ownFile !== undefined ? 0 : 1,
    bodyRef: ownFile?.path,
  });
  if (parsed === undefined) return;
  ingestAttachments(store, ingest, parsed);
  getCalendarApp().keepInviteReply(store, env, parsed.attachments.map(toMailFile));
}
