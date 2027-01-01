import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ReminderOriginView, SourceKind } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";

import type { MailEnvelopeRecord } from "../adapters/mail/envelopeReader.ts";
import {
  readMailByMessageId,
  readShownFolderMessage,
} from "../adapters/mail/mailFolderEnvelope.ts";
import { personMeta } from "../adapters/mail/mailSyncHelpers.ts";
import { queryItemAttachments, readLiveBody } from "../adapters/mail/MailThreadMessages.ts";
import { readDeletedCheck } from "../adapters/mail/SearchMailQuery.ts";
import { type ChatSenderRow, readSenderAvatarUrl } from "./chatAvatars.ts";
import {
  messageIdForms,
  shownFolderMessageId,
  shownMessageId,
  type StoredMailIdentity,
} from "./mailIdentity.ts";
import { findNamedItemId, resolveItemId } from "./OpenedItemQuery.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { findMessageLink, type LinkedMessage } from "./reminderLinks.ts";
import { buildVisibleItemCondition, resolveSearchTargetId } from "./SearchEntityQueries.ts";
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

function isOwnAddress(db: DatabaseSync, address: string): boolean {
  return queryOwnMailAddresses(db).has(address.toLowerCase());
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
  const isChat = isChatSource(row.source);
  const isOwnMail = row.source === "mail" && isOwnAddress(db, row.sender_email);
  const targetId = resolveSearchTargetId(row);
  return {
    targetId,
    source: row.source as SourceKind,
    accountId: row.account_id,
    placeName: (isChat ? row.container_name : null) ?? row.subject,
    isDirectMessage: row.container_kind === "dm",
    inboxId: row.source === "mail" ? (row.inbox_id ?? targetId) : undefined,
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
    inboxId: targetId,
    isOwn: env.inSent || isOwnAddress(db, env.senderEmail),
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
 * The origin among copies from Apple Mail's index: the newest one that is only in Apple Mail, or
 * nothing when it was deleted in Airdust.
 */
function readCopyOrigin(
  db: DatabaseSync,
  copies: ReadonlyArray<MailEnvelopeRecord>,
): ReminderOriginView | undefined {
  const newestFirst = copies.toSorted((a, b) => b.dateReceivedMs - a.dateReceivedMs);
  const isDeleted = readDeletedCheck({ db });
  const newest = newestFirst.find((mail) => !isDeleted(mail));
  return newest === undefined ? undefined : toFolderOrigin(db, newest);
}

/** The copies of a mail in Apple Mail in the accounts that are on, found through its own index. */
function readShownCopies(db: DatabaseSync, messageId: string): ReadonlyArray<MailEnvelopeRecord> {
  const accounts = sqlAll<{ readonly id: string }>(db, `SELECT id FROM accounts WHERE enabled = 1`);
  const enabled = new Set(accounts.map(({ id }) => id));
  return readMailByMessageId(messageId).filter((mail) => enabled.has(mail.accountId));
}

interface StoredCopyRow extends StoredMailIdentity {
  readonly id: string;
  readonly thread_id: string;
  readonly is_shown: number;
}

/** The stored copies of a mail in the accounts that are on: first the shown ones, then the newest. */
function readStoredCopies(db: DatabaseSync, messageId: string): ReadonlyArray<StoredCopyRow> {
  return sqlAll<StoredCopyRow>(
    db,
    `SELECT i.id, i.thread_id, i.external_id, i.account_id, i.global_key, i.sender_email,
            i.created_at, ${IS_SHOWN_SQL} AS is_shown
     FROM items i
     WHERE i.source = 'mail' AND i.global_key IN (?, ?) AND ${IS_ACCOUNT_ON_SQL}
     ORDER BY is_shown DESC, i.created_at DESC, i.id`,
    ...messageIdForms(messageId),
  );
}

/**
 * A mail by its Message-ID. What Airdust keeps comes first, so it is also found while Apple Mail's
 * index cannot be read, and stays gone when it was deleted in Airdust. When `requireSingleThread`
 * is set, matching copies across multiple conversations are refused rather than picking
 * arbitrarily.
 */
function readMailOrigin(
  db: DatabaseSync,
  messageId: string,
  options?: {
    readonly isMeant?: (shownId: string) => boolean;
    readonly requireSingleThread?: boolean;
  },
): ReminderOriginView | undefined {
  const isMeant = options?.isMeant ?? (() => true);
  const matched = readStoredCopies(db, messageId).filter((row) => isMeant(shownMessageId(row)));
  if (matched.length > 0) {
    if (options?.requireSingleThread && new Set(matched.map((row) => row.thread_id)).size > 1) {
      return undefined;
    }
    const [first] = matched;
    return first?.is_shown === 1 ? readStoredOrigin(db, first.id) : undefined;
  }
  const copies = readShownCopies(db, messageId);
  return readCopyOrigin(
    db,
    copies.filter((mail) => isMeant(shownFolderMessageId(mail))),
  );
}

/** The very message a reminder was made from, or nothing when that one is gone or deleted. */
function readLinkedOrigin(db: DatabaseSync, link: ReminderLink): ReminderOriginView | undefined {
  const itemId = findNamedItemId(db, link.itemId);
  const isStored = sqlGet(db, `SELECT 1 FROM items WHERE id = ?`, itemId ?? "") !== undefined;
  if (itemId !== undefined && isStored) return readStoredOrigin(db, itemId);
  if (link.messageId === null) {
    const resolvedId = resolveItemId(db, link.itemId);
    return resolvedId === undefined ? undefined : readStoredOrigin(db, resolvedId);
  }
  return readMailOrigin(db, link.messageId, {
    isMeant: (shownId) => isSameShownMessage(shownId, link.itemId),
    requireSingleThread: true,
  });
}

function readNotesOrigin(db: DatabaseSync, link: LinkedMessage): ReminderOriginView | undefined {
  if (link.source === "mail") return readMailOrigin(db, link.messageId);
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
 * Airdust or when its notes hold a link to it, never guessed from the words. It is asked for after
 * every change in the store, so it never goes through all stored mail.
 */
export function queryReminderOrigin(
  db: DatabaseSync,
  reminderId: string,
): ReminderOriginView | undefined {
  const reminder = sqlGet<{ readonly notes: string }>(
    db,
    `SELECT notes FROM reminders_index WHERE id = ? AND ${IS_SWITCHED_ON_SQL} AND is_included = 1`,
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
