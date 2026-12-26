import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ReminderOriginView, SourceKind } from "@airdust/contracts";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";

import type { MailEnvelopeRecord } from "../adapters/mail/envelopeReader.ts";
import {
  readMailByMessageId,
  readShownFolderMessage,
} from "../adapters/mail/mailFolderEnvelope.ts";
import {
  messageIdForms,
  shownFolderMessageId,
  type StoredMailIdentity,
} from "../adapters/mail/mailIdentity.ts";
import { personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { type ChatSenderRow, readSenderAvatarUrl } from "./chatAvatars.ts";
import { queryItemAttachments, readLiveBody } from "./MailThreadMessages.ts";
import { resolveItemId } from "./OpenedItemQuery.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { findMessageLink, type LinkedMessage } from "./reminderLinks.ts";
import { buildVisibleItemCondition, resolveSearchTargetId } from "./SearchEntityQueries.ts";
import { readDeletedCheck } from "./SearchMailQuery.ts";
import { IS_SWITCHED_ON_SQL } from "./SnapshotExtrasQuery.ts";
import type { ReminderLink } from "./storedReminderLinks.ts";

const IS_ACCOUNT_ON_SQL = `i.account_id IN (SELECT id FROM accounts WHERE enabled = 1)`;
const IS_SHOWN_SQL = `${IS_ACCOUNT_ON_SQL} AND ${buildVisibleItemCondition("i")}`;

interface OriginRow extends StoredMailIdentity, ChatSenderRow {
  readonly item_id: string;
  readonly inbox_id: string | null;
  readonly source: string;
  readonly thread_id: string;
  readonly container_id: string | null;
  readonly container_kind: string | null;
  readonly container_name: string | null;
  readonly parent_item_id: string | null;
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly subject: string;
  readonly snippet: string;
}

function isOwnAddress(db: DatabaseSync, accountId: string, address: string): boolean {
  return queryOwnMailAddresses(db, accountId).has(address.toLowerCase());
}

function readStoredOrigin(db: DatabaseSync, itemId: string): ReminderOriginView | undefined {
  const row = sqlGet<OriginRow>(
    db,
    `SELECT i.id AS item_id, i.source, i.account_id, i.external_id, i.global_key, i.thread_id,
            i.container_id, i.parent_item_id, i.sender_subject_id, i.sender_name, i.sender_email,
            i.sender_initials, i.sender_tint, i.sender_avatar_url, i.created_at, i.subject,
            i.snippet, (i.flags_mask & 8) != 0 AS is_self, c.kind AS container_kind,
            c.name AS container_name,
            (SELECT id FROM inbox_items WHERE thread_id = i.thread_id LIMIT 1) AS inbox_id
     FROM items i LEFT JOIN containers c ON c.id = i.container_id
     WHERE i.id = ? AND ${IS_SHOWN_SQL}`,
    itemId,
  );
  if (row === undefined) return undefined;
  const isChat = row.source === "teams" || row.source === "slack";
  const isOwnMail = row.source === "mail" && isOwnAddress(db, row.account_id, row.sender_email);
  return {
    targetId: resolveSearchTargetId(row),
    source: row.source as SourceKind,
    accountId: row.account_id,
    placeName: (isChat ? row.container_name : null) ?? row.subject,
    isDirectMessage: row.container_kind === "dm",
    channelId: isChat ? (row.container_id ?? undefined) : undefined,
    threadParentId: row.parent_item_id ?? undefined,
    isOwn: row.is_self === 1 || isOwnMail,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: readSenderAvatarUrl(db, row),
    sentAt: row.created_at,
    text: row.snippet,
    attachments: queryItemAttachments(db, row.item_id).filter((file) => !file.isInline),
  };
}

function toFolderOrigin(db: DatabaseSync, env: MailEnvelopeRecord): ReminderOriginView {
  const { initials, tint } = personMeta(env.senderEmail, env.senderName, false);
  const targetId = shownFolderMessageId(env);
  const body = readLiveBody(readShownFolderMessage(targetId) ?? env);
  return {
    targetId,
    source: "mail",
    accountId: env.accountId,
    placeName: env.subject,
    isDirectMessage: false,
    isOwn: env.inSent || isOwnAddress(db, env.accountId, env.senderEmail),
    senderName: env.senderName,
    senderEmail: env.senderEmail,
    initials,
    tint: tint as AvatarTint,
    sentAt: env.dateReceivedMs,
    text: env.summary || (body.paragraphs[0] ?? ""),
    attachments: (body.parsedAttachments ?? []).filter((file) => !file.isInline),
  };
}

/**
 * Finds a mail that Airdust does not keep in Apple Mail, outside its trash, junk and drafts and the
 * conversations deleted in Airdust. The newest one, when several have the same Message-ID.
 */
function readFolderOrigin(
  db: DatabaseSync,
  messageId: string,
  isMeant: (env: MailEnvelopeRecord) => boolean = () => true,
): ReminderOriginView | undefined {
  const accounts = sqlAll<{ readonly id: string }>(db, `SELECT id FROM accounts WHERE enabled = 1`);
  const enabled = new Set(accounts.map(({ id }) => id));
  const isDeleted = readDeletedCheck({ db });
  const env = readMailByMessageId(messageId)
    .filter((mail) => enabled.has(mail.accountId) && isMeant(mail) && !isDeleted(mail))
    .toSorted((a, b) => b.dateReceivedMs - a.dateReceivedMs)
    .at(0);
  return env === undefined ? undefined : toFolderOrigin(db, env);
}

/** The very message a reminder was made from, or nothing when that one is gone or deleted. */
function readLinkedOrigin(db: DatabaseSync, link: ReminderLink): ReminderOriginView | undefined {
  const itemId = resolveItemId(db, link.itemId);
  const isStored = sqlGet(db, `SELECT 1 FROM items WHERE id = ?`, itemId ?? "") !== undefined;
  if (itemId !== undefined && isStored) return readStoredOrigin(db, itemId);
  if (link.messageId === null) return undefined;
  return readFolderOrigin(db, link.messageId, (env) =>
    isSameShownMessage(shownFolderMessageId(env), link.itemId),
  );
}

/** The mail of a link in the notes, one of them when several accounts have it. */
function readMailLinkOrigin(db: DatabaseSync, messageId: string): ReminderOriginView | undefined {
  const copies = sqlAll<{ readonly id: string; readonly is_shown: number }>(
    db,
    `SELECT i.id, ${IS_SHOWN_SQL} AS is_shown FROM items i
     WHERE i.source = 'mail' AND i.global_key IN (?, ?) AND ${IS_ACCOUNT_ON_SQL}
     ORDER BY is_shown DESC, i.created_at DESC, i.id LIMIT 1`,
    ...messageIdForms(messageId),
  );
  const [copy] = copies;
  if (copy === undefined) return readFolderOrigin(db, messageId);
  return copy.is_shown === 1 ? readStoredOrigin(db, copy.id) : undefined;
}

function readNotesOrigin(db: DatabaseSync, link: LinkedMessage): ReminderOriginView | undefined {
  if (link.source === "mail") return readMailLinkOrigin(db, link.messageId);
  const message = sqlGet<{ readonly id: string }>(
    db,
    `SELECT i.id FROM items i JOIN containers c ON c.id = i.container_id
     WHERE c.external_id = ? AND i.source = ? AND i.external_id = ? AND ${IS_SHOWN_SQL}
     ORDER BY i.created_at DESC, i.id LIMIT 1`,
    link.channelId,
    link.source,
    link.messageId,
  );
  return message === undefined ? undefined : readStoredOrigin(db, message.id);
}

/**
 * The message or note a shown reminder came from. Known when the reminder was made from it in
 * Airdust or when its notes hold a link to it, never guessed from the words.
 */
export function queryReminderOrigin(
  db: DatabaseSync,
  reminderId: string,
): ReminderOriginView | undefined {
  const reminder = sqlGet<{ readonly notes: string }>(
    db,
    `SELECT notes FROM reminders_index WHERE id = ? AND ${IS_SWITCHED_ON_SQL}`,
    reminderId,
  );
  if (reminder === undefined) return undefined;
  const stored = sqlGet<ReminderLink>(
    db,
    `SELECT item_id AS itemId, message_id AS messageId FROM reminder_links WHERE reminder_id = ?`,
    reminderId,
  );
  if (stored !== undefined) return readLinkedOrigin(db, stored);
  const link = findMessageLink(reminder.notes);
  return link === undefined ? undefined : readNotesOrigin(db, link);
}
