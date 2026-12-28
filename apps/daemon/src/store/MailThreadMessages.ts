import type { DatabaseSync } from "node:sqlite";

import type { AttachmentView, AvatarTint, MailThreadMessage } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { readMailConversation } from "../adapters/mail/mailConversation.ts";
import type { FolderEnvelopeDetailRow } from "../adapters/mail/mailFolderEnvelope.ts";
import {
  identityOfCurrent,
  identityOfStored,
  shownFolderMessageId,
  shownMessageId,
} from "../adapters/mail/mailIdentity.ts";
import { personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import {
  bareMessageId,
  type CurrentMailMessage,
  type StoredMailFile,
} from "../adapters/mail/storedMailFiles.ts";
import { isFormForMe } from "../outbox/mailParties.ts";
import {
  type HydratedMailBody,
  deferredMailBody,
  hydrateMailBodyFromEmlx,
  hydrateStoredMailBody,
  missingMailBody,
} from "./MailBodyHydrator.ts";
import {
  describeCorrespondence,
  matchCorrespondence,
  type MailCorrespondence,
} from "./mailCorrespondence.ts";
import { createMailLinker } from "./mailLink.ts";
import { type MailAuthor, pickMailToAnswer, queryOwnMailAddresses } from "./ownMail.ts";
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
}

/** Lists the stored files of one message. */
export function queryItemAttachments(db: DatabaseSync, itemId: string): Array<AttachmentView> {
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
    if (known === undefined) return att;
    return {
      ...att,
      id: known.id,
      previewPages: known.previewPages ?? att.previewPages,
      previewTitle: known.previewTitle ?? att.previewTitle,
    };
  });
}

/** Which conversation to show, within its account. */
export interface MailThreadKey {
  readonly threadId: string;
  readonly accountId: string;
  /** A message of it in Apple Mail, for a conversation Airdust may have stored nothing of. */
  readonly known?: StoredMailFile | undefined;
}

function formatMessageTime(createdAt: number, nowMs: number): string {
  const time = formatClock(createdAt);
  const day = formatDayLabel(createdAt, nowMs);
  return day === "Today" ? time : `${day}, ${time}`;
}

/** What every message of a thread is shown with. */
export interface MailDetailContext {
  readonly db: DatabaseSync;
  readonly nowMs: number;
}

/** Reads the text and attachments of a message from its file, when Apple Mail keeps one. */
export function readLiveBody(env: FolderEnvelopeDetailRow): HydratedMailBody {
  if (env.emlxPath === undefined) return missingMailBody(env.summary);
  return hydrateMailBodyFromEmlx(env.emlxPath, env.rfcMessageId, env.summary);
}

/** A message of a thread, with whose mail it is. */
export type AuthoredMailMessage = MailThreadMessage & { readonly author: MailAuthor };

interface ReadOptions extends MailCorrespondence {
  readonly withBody: boolean;
}

/** Shows a message straight from Apple Mail that the store does not hold. */
export function mapLiveMessage(
  { nowMs }: MailDetailContext,
  env: FolderEnvelopeDetailRow,
  { withBody, ...correspondence }: ReadOptions,
): AuthoredMailMessage {
  const body = withBody ? readLiveBody(env) : deferredMailBody();
  const meta = personMeta(env.senderEmail, env.senderName, false);
  return {
    id: shownFolderMessageId(env),
    senderName: env.senderName,
    senderEmail: env.senderEmail,
    ...describeCorrespondence(body, correspondence),
    time: formatMessageTime(env.dateReceivedMs, nowMs),
    createdAt: env.dateReceivedMs,
    initials: meta.initials,
    tint: meta.tint as AvatarTint,
    snippet: env.summary || (body.paragraphs[0] ?? ""),
    bodyParagraphs: body.paragraphs,
    bodyHtml: body.bodyHtml,
    author: correspondence.author,
    isPartial: body.isPartial,
    isDeferred: body.isDeferred,
    attachments: [...(body.parsedAttachments ?? [])],
  };
}

function mapStoredMessage(
  { db, nowMs }: MailDetailContext,
  row: RawMailItemRow,
  { withBody, ...correspondence }: ReadOptions,
): AuthoredMailMessage {
  const body = withBody ? hydrateStoredMailBody(db, row) : deferredMailBody();
  const attachments = resolveAttachments(db, row, body.parsedAttachments);
  return {
    id: shownMessageId(row),
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    ...describeCorrespondence(body, correspondence),
    time: formatMessageTime(row.created_at, nowMs),
    createdAt: row.created_at,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    snippet: row.snippet,
    bodyParagraphs: body.paragraphs,
    bodyHtml: body.bodyHtml,
    author: correspondence.author,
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
  readonly accountId: string;
  readonly messageId: string;
  readonly createdAt: number;
  readonly author: MailAuthor;
  readonly senderEmail: string;
  readonly snippet: string;
  readonly locateFile: () => string | undefined;
  readonly read: (withBody: boolean) => AuthoredMailMessage;
}

function toLiveEntry(
  context: MailDetailContext,
  live: CurrentMailMessage,
  correspondence: MailCorrespondence,
): ThreadEntry {
  return {
    id: shownFolderMessageId(live),
    accountId: live.accountId,
    messageId: live.rfcMessageId,
    createdAt: live.dateReceivedMs,
    author: correspondence.author,
    senderEmail: live.senderEmail,
    snippet: live.summary,
    locateFile: () => live.emlxPath,
    read: (withBody) => mapLiveMessage(context, live, { ...correspondence, withBody }),
  };
}

function listThreadEntries(context: MailDetailContext, thread: MailThreadKey): Array<ThreadEntry> {
  const rows = sqlAll<RawMailItemRow>(
    context.db,
    `SELECT rowid, id, external_id, account_id, global_key, sender_name, sender_email, sender_initials,
            sender_tint, sender_avatar_url, created_at, subject, snippet, body_state, body_ref
     FROM items WHERE thread_id = ? AND account_id = ? ORDER BY created_at DESC`,
    thread.threadId,
    thread.accountId,
  );
  const known = thread.known === undefined ? rows : [...rows, thread.known];
  const conversation = readMailConversation(context, known);
  const { messages, locateFile } = conversation;
  const correspondenceOf = matchCorrespondence(context.db, thread.accountId, conversation);
  const copies = pickCopies(messages);
  const entries = rows.map((row): ThreadEntry => {
    const correspondence = correspondenceOf({
      identity: identityOfStored(row),
      messageId: row.global_key,
      senderEmail: row.sender_email,
      locateFile: () => locateFile(row),
    });
    return {
      id: shownMessageId(row),
      accountId: row.account_id,
      messageId: row.global_key,
      createdAt: row.created_at,
      author: correspondence.author,
      senderEmail: row.sender_email,
      snippet: row.snippet,
      locateFile: () => locateFile(row),
      read: (withBody) => {
        const shown = withBody ? withCurrentFile(row, locateFile(row)) : row;
        return mapStoredMessage(context, shown, { ...correspondence, withBody });
      },
    };
  });
  for (const row of rows) copies.delete(row.global_key);
  for (const live of copies.values()) {
    const correspondence = correspondenceOf({
      identity: identityOfCurrent(live),
      messageId: live.rfcMessageId,
      senderEmail: live.senderEmail,
      locateFile: () => live.emlxPath,
    });
    entries.push(toLiveEntry(context, live, correspondence));
  }
  return entries.sort((a, b) => a.createdAt - b.createdAt);
}

/** The messages of a thread, and the one Reply and Forward act on. */
export interface ShownThread {
  readonly messages: Array<AuthoredMailMessage>;
  /** Whether the message with this `Message-ID` is among them, with something to read. */
  readonly hasCopyOf: (messageId: string) => boolean;
  readonly messageToAnswerId: string | undefined;
}

/**
 * The thread's messages, oldest first: the stored ones and the rest Apple Mail keeps elsewhere.
 * Only the newest message, the one to answer and as many of the newest as asked for carry their
 * body; the others are deferred.
 */
export function queryShownThread(
  context: MailDetailContext,
  thread: MailThreadKey,
  options: { readonly newestWithBody: number } = { newestWithBody: 0 },
): ShownThread {
  const entries = listThreadEntries(context, thread);
  const newest = entries.at(-1);
  const ownAddresses = queryOwnMailAddresses(context.db);
  const toAnswer = pickMailToAnswer(entries, (entry) => isFormForMe(entry, ownAddresses));
  const linkTo = createMailLinker(context.db, entries);
  const firstWithBody = entries.length - options.newestWithBody;
  const messages = entries.map((entry, index) => ({
    ...entry.read(index >= firstWithBody || entry === newest || entry === toAnswer),
    link: linkTo(entry.messageId),
  }));
  return {
    messages,
    hasCopyOf: (messageId) =>
      entries.some(
        (entry) =>
          bareMessageId(entry.messageId) === bareMessageId(messageId) &&
          (entry.snippet.length > 0 || entry.locateFile() !== undefined),
      ),
    messageToAnswerId: toAnswer?.id,
  };
}

/** Some messages of a thread with their bodies. */
export function queryThreadMessages(
  context: MailDetailContext,
  thread: MailThreadKey,
  messageIds: ReadonlySet<string>,
): Array<AuthoredMailMessage> {
  const entries = listThreadEntries(context, thread);
  const linkTo = createMailLinker(context.db, entries);
  return entries
    .filter((entry) => messageIds.has(entry.id))
    .map((entry) => ({ ...entry.read(true), link: linkTo(entry.messageId) }));
}
