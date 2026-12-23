import type { StoreDb } from "../../store/StoreDb.ts";
import type { ParsedEmlxMessage } from "./emlxParser.ts";
import type { MailEnvelopeRecord } from "./envelopeReader.ts";
import { htmlToParagraphs } from "./htmlText.ts";
import { makeThreadAndInboxIds, personMeta } from "./mailSyncHelpers.ts";
import { readMessageFile } from "./storedMailFiles.ts";

/** Everything one message needs on its way from Apple Mail's index into the store. */
export interface MailIngest {
  readonly env: MailEnvelopeRecord;
  readonly emlxPath: string | undefined;
  readonly ownAddress: string;
  readonly isFixture: boolean;
}

/** The store's id for the Apple Mail message with this row id. */
export function mailItemId(rowId: number): string {
  return `mail-row-${String(rowId)}`;
}

/** The store's flag bits for a message: unread, flagged, sent by the account itself. */
export function mailFlagsMask(env: MailEnvelopeRecord, ownAddress: string): number {
  const isSelf = env.senderEmail.toLowerCase() === ownAddress.toLowerCase();
  return (env.read ? 0 : 1) | (env.flagged ? 2 : 0) | (isSelf ? 8 : 0);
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

function upsertSenderEndpoint(store: StoreDb, ingest: MailIngest): void {
  const { env, isFixture, ownAddress } = ingest;
  const meta = personMeta(env.senderEmail, env.senderName, isFixture);
  const subjectId = env.senderEmail.toLowerCase();
  store.db
    .prepare(
      `INSERT OR REPLACE INTO identity_endpoints(
         account_id, source, subject_id, kind, value_norm, display_name, initials, tint, avatar_url, is_self, presence
       ) VALUES (?, 'mail', ?, 'email', ?, ?, ?, ?, ?, ?, 'unknown')`,
    )
    .run(
      env.accountId,
      subjectId,
      subjectId,
      env.senderName,
      meta.initials,
      meta.tint,
      meta.avatar ?? null,
      subjectId === ownAddress.toLowerCase() ? 1 : 0,
    );
}

/** Reads one message from disk and stores it, replacing whatever its row id held before. */
export function ingestMailMessage(store: StoreDb, ingest: MailIngest): void {
  const { env, emlxPath, isFixture } = ingest;
  const parsed = emlxPath !== undefined ? readMessageFile(emlxPath, env.rfcMessageId) : undefined;
  const meta = personMeta(env.senderEmail, env.senderName, isFixture);
  const itemId = mailItemId(env.rowId);
  const bodyRef = parsed === undefined ? undefined : emlxPath;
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
    flagsMask: mailFlagsMask(env, ingest.ownAddress),
    bodyState: bodyRef !== undefined ? 0 : 1,
    bodyRef,
  });
  if (parsed !== undefined) ingestAttachments(store, ingest, parsed);
}
