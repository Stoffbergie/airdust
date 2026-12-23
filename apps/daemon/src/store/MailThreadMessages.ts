import type { DatabaseSync } from "node:sqlite";

import type { AttachmentView, AvatarTint, MailThreadMessage } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { readMailConversation } from "../adapters/mail/mailConversation.ts";
import type { FolderEnvelopeDetailRow } from "../adapters/mail/mailFolderEnvelope.ts";
import { shownFolderMessageId, shownMessageId } from "../adapters/mail/mailIdentity.ts";
import { personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import type { CurrentMailMessage, StoredMailFile } from "../adapters/mail/storedMailFiles.ts";
import {
  type HydratedMailBody,
  deferredMailBody,
  hydrateMailBodyFromEmlx,
  hydrateStoredMailBody,
  missingMailBody,
} from "./MailBodyHydrator.ts";
import { formatBytesLabel, sqlAll } from "./queryRows.ts";

interface RawMailItemRow extends StoredMailFile {
  readonly rowid: number;
  readonly id: string;
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly sender_avatar_url: string | null;
  readonly subject: string;
  readonly snippet: string;
  readonly body_state: number;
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

/** Which conversation to show, within its account. */
export interface MailThreadKey {
  readonly threadId: string;
  readonly accountId: string;
}

function formatMessageTime(createdAt: number, nowMs: number): string {
  const time = formatClock(createdAt);
  const day = formatDayLabel(createdAt, nowMs);
  return day === "Today" ? time : `${day}, ${time}`;
}

/** What every message of a thread is shown with. */
export interface MailDetailContext {
  readonly db: DatabaseSync;
  readonly fallbackTo: string;
  readonly nowMs: number;
}

function summariseRecipients(body: HydratedMailBody): string {
  const names = [...body.toList, ...body.ccList].map((r) => r.split("<")[0]?.trim() || r);
  return `to ${names.join(", ")}`;
}

function readLiveBody(env: FolderEnvelopeDetailRow, fallbackTo: string): HydratedMailBody {
  if (env.emlxPath === undefined) return missingMailBody(env.summary, fallbackTo);
  return hydrateMailBodyFromEmlx(env.emlxPath, env.rfcMessageId, env.summary, fallbackTo);
}

/** Shows a message straight from Apple Mail that the store does not hold. */
export function mapLiveMessage(
  { fallbackTo, nowMs }: MailDetailContext,
  env: FolderEnvelopeDetailRow,
  withBody = true,
): MailThreadMessage {
  const body = withBody ? readLiveBody(env, fallbackTo) : deferredMailBody(fallbackTo);
  const meta = personMeta(env.senderEmail, env.senderName, false);
  return {
    id: shownFolderMessageId(env),
    senderName: env.senderName,
    senderEmail: env.senderEmail,
    recipientsSummary: summariseRecipients(body),
    toList: body.toList,
    ccList: body.ccList,
    time: formatMessageTime(env.dateReceivedMs, nowMs),
    createdAt: env.dateReceivedMs,
    initials: meta.initials,
    tint: meta.tint as AvatarTint,
    snippet: env.summary || (body.paragraphs[0] ?? ""),
    bodyParagraphs: body.paragraphs,
    bodyHtml: body.bodyHtml,
    isSelf: env.senderEmail.toLowerCase() === fallbackTo.toLowerCase(),
    isPartial: body.isPartial,
    isDeferred: body.isDeferred,
    attachments: [...(body.parsedAttachments ?? [])],
  };
}

function mapStoredMessage(
  { db, fallbackTo, nowMs }: MailDetailContext,
  row: RawMailItemRow,
  withBody: boolean,
): MailThreadMessage {
  const body = withBody ? hydrateStoredMailBody(db, row, fallbackTo) : deferredMailBody(fallbackTo);
  const attachments = resolveAttachments(db, row, body.parsedAttachments);
  return {
    id: shownMessageId(row),
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    recipientsSummary: summariseRecipients(body),
    toList: body.toList,
    ccList: body.ccList,
    time: formatMessageTime(row.created_at, nowMs),
    createdAt: row.created_at,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    snippet: row.snippet,
    bodyParagraphs: body.paragraphs,
    bodyHtml: body.bodyHtml,
    isSelf: (row.flags_mask & 8) !== 0,
    isPartial: body.isPartial,
    isDeferred: body.isDeferred,
    attachments,
  };
}

/** Uses the message file Apple Mail has now, which moves when a mail is filed or fully downloaded. */
function withCurrentFile(row: RawMailItemRow, emlxPath: string | undefined): RawMailItemRow {
  if (emlxPath === undefined) return { ...row, body_ref: null };
  return { ...row, body_state: 0, body_ref: emlxPath };
}

/** Picks one copy of every message, one Apple Mail has downloaded if there is any. */
function pickCopies(
  conversation: ReadonlyArray<CurrentMailMessage>,
): Map<string, CurrentMailMessage> {
  const copies = new Map<string, CurrentMailMessage>();
  for (const live of conversation) {
    const picked = copies.get(live.rfcMessageId);
    if (picked === undefined || (picked.emlxPath === undefined && live.emlxPath !== undefined)) {
      copies.set(live.rfcMessageId, live);
    }
  }
  return copies;
}

interface ThreadEntry {
  readonly id: string;
  readonly createdAt: number;
  readonly isSelf: boolean;
  readonly read: (withBody: boolean) => MailThreadMessage;
}

function toLiveEntry(context: MailDetailContext, live: CurrentMailMessage): ThreadEntry {
  return {
    id: shownFolderMessageId(live),
    createdAt: live.dateReceivedMs,
    isSelf: live.senderEmail.toLowerCase() === context.fallbackTo.toLowerCase(),
    read: (withBody) => mapLiveMessage(context, live, withBody),
  };
}

function listThreadEntries(context: MailDetailContext, thread: MailThreadKey): Array<ThreadEntry> {
  const rows = sqlAll<RawMailItemRow>(
    context.db,
    `SELECT rowid, id, external_id, account_id, global_key, sender_name, sender_email, sender_initials,
            sender_tint, sender_avatar_url, created_at, subject, snippet, body_state, body_ref, flags_mask
     FROM items WHERE thread_id = ? AND account_id = ? ORDER BY created_at DESC`,
    thread.threadId,
    thread.accountId,
  );
  const { messages, locateFile } = readMailConversation(context, rows);
  const copies = pickCopies(messages);
  const entries = rows.map((row): ThreadEntry => ({
    id: shownMessageId(row),
    createdAt: row.created_at,
    isSelf: (row.flags_mask & 8) !== 0,
    read: (withBody) => {
      const shown = withBody ? withCurrentFile(row, locateFile(row)) : row;
      return mapStoredMessage(context, shown, withBody);
    },
  }));
  for (const row of rows) copies.delete(row.global_key);
  for (const live of copies.values()) entries.push(toLiveEntry(context, live));
  return entries.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * The thread's messages, oldest first: the stored ones and the rest Apple Mail keeps elsewhere.
 * Only the newest message, the newest one received and as many of the newest as asked for carry
 * their body; the others are deferred.
 */
export function queryThreadMessages(
  context: MailDetailContext,
  thread: MailThreadKey,
  options: { readonly newestWithBody: number } = { newestWithBody: 0 },
): Array<MailThreadMessage> {
  const entries = listThreadEntries(context, thread);
  const newest = entries.at(-1);
  const newestReceived = entries.findLast((entry) => !entry.isSelf);
  const firstWithBody = entries.length - options.newestWithBody;
  return entries.map((entry, index) =>
    entry.read(index >= firstWithBody || entry === newest || entry === newestReceived),
  );
}

/** One message of a thread with its body. */
export function queryThreadMessage(
  context: MailDetailContext,
  thread: MailThreadKey,
  messageId: string,
): MailThreadMessage | undefined {
  return listThreadEntries(context, thread)
    .find((entry) => entry.id === messageId)
    ?.read(true);
}
