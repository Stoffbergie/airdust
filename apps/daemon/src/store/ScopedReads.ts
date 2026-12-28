// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { isChatSource } from "@airdust/shared/chatSources";
import { findShownMessage } from "@airdust/shared/mailMessageId";

import { shownMessageId, type StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { findFolderMail } from "./FolderMailQuery.ts";
import { writeMailPerson } from "./mailCorrespondence.ts";
import { type MailThreadKey, queryShownThread, queryThreadMessages } from "./MailThreadMessages.ts";
import { findNamedItemId } from "./OpenedItemQuery.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { resolveDueTime } from "./reminderDue.ts";
import { findEvent } from "./ScopedEvents.ts";
import {
  type AccountFilter,
  filterAccounts,
  formatLocalIso,
  type ScopedItem,
} from "./ScopedItem.ts";
import { queryNoteBody } from "./SnapshotExtrasQuery.ts";

const MAIL_MESSAGE_LIMIT = 20;
const CHAT_MESSAGES_BEFORE = 40;
const CHAT_MESSAGES_AFTER = 10;

interface ItemRow extends StoredMailIdentity {
  readonly id: string;
  readonly source: string;
  readonly thread_id: string;
  readonly container_id: string | null;
  readonly subject: string;
  readonly snippet: string;
}

/** Picks the chats that are in the allowed accounts and that the owner has not hidden. */
export function queryIncludedChatIds(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  chatIds: ReadonlyArray<string>,
): Set<string> {
  const accounts = filterAccounts(accountIds);
  const rows = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM containers
     WHERE id IN (SELECT value FROM json_each(?)) AND +${accounts.sql}
       AND kind IN ('channel', 'dm') AND is_included = 1`,
    JSON.stringify(chatIds),
    ...accounts.ids,
  );
  return new Set(rows.map((row) => row.id));
}

/** Lists channels and direct messages in the allowed chat accounts, most recent first. */
export function listScopedChats(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): Array<Record<string, unknown>> {
  const accounts = filterAccounts(accountIds);
  return sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly kind: string;
    readonly name: string;
    readonly workspace_name: string;
    readonly unread_count: number;
    readonly last_at: number | null;
  }>(
    db,
    `SELECT id, account_id, kind, name, workspace_name, unread_count,
            (SELECT MAX(i.created_at) FROM items i WHERE i.container_id = containers.id) AS last_at
     FROM containers WHERE ${accounts.sql} AND kind IN ('channel', 'dm') AND is_included = 1
     ORDER BY last_at DESC`,
    ...accounts.ids,
  ).map((row) => ({
    id: row.id,
    accountId: row.account_id,
    kind: row.kind === "dm" ? "direct message" : "channel",
    name: row.name,
    workspace: row.workspace_name || undefined,
    unread: row.unread_count,
    lastMessageAt: row.last_at === null ? undefined : formatLocalIso(row.last_at),
  }));
}

function readChat(
  db: DatabaseSync,
  accounts: AccountFilter,
  target: { readonly containerId: string; readonly aroundMs: number },
): ScopedItem | undefined {
  const container = sqlGet<{ readonly account_id: string; readonly name: string }>(
    db,
    `SELECT account_id, name FROM containers WHERE id = ? AND is_included = 1 AND ${accounts.sql}`,
    target.containerId,
    ...accounts.ids,
  );
  if (container === undefined) return undefined;
  const readMessages = (condition: string, limit: number) =>
    sqlAll<{
      readonly id: string;
      readonly sender_name: string;
      readonly created_at: number;
      readonly snippet: string;
      readonly parent_item_id: string | null;
    }>(
      db,
      `SELECT id, sender_name, created_at, snippet, parent_item_id FROM items
       WHERE container_id = ? AND +account_id = ? AND created_at ${condition} LIMIT ${String(limit)}`,
      target.containerId,
      container.account_id,
      target.aroundMs,
    );
  const earlier = readMessages(
    "<= ? ORDER BY created_at DESC, rowid ASC",
    CHAT_MESSAGES_BEFORE + 1,
  );
  const later = readMessages("> ? ORDER BY created_at ASC, rowid DESC", CHAT_MESSAGES_AFTER + 1);
  const messages = [
    ...earlier.slice(0, CHAT_MESSAGES_BEFORE).reverse(),
    ...later.slice(0, CHAT_MESSAGES_AFTER),
  ];
  return {
    kind: "chat",
    id: target.containerId,
    accountId: container.account_id,
    title: container.name,
    hasEarlierMessages: earlier.length > CHAT_MESSAGES_BEFORE,
    hasLaterMessages: later.length > CHAT_MESSAGES_AFTER,
    messages: messages.map((message) => ({
      id: message.id,
      from: message.sender_name,
      at: formatLocalIso(message.created_at),
      text: message.snippet,
      replyTo: message.parent_item_id ?? undefined,
    })),
  };
}

function readMailThread(
  db: DatabaseSync,
  thread: MailThreadKey & { readonly storedId: string; readonly subject: string },
): ScopedItem | undefined {
  const inbox = sqlGet<{ readonly id: string; readonly state: string }>(
    db,
    `SELECT id, state FROM inbox_items WHERE thread_id = ? AND account_id = ? AND kind = 'mail' LIMIT 1`,
    thread.threadId,
    thread.accountId,
  );
  const context = { db, nowMs: Date.now() };
  const { messages: all } = queryShownThread(context, thread);
  const named = findShownMessage(all, thread.storedId);
  if (all.length === 0 || (thread.known !== undefined && !named)) return undefined;
  const newest = Math.max(0, all.length - MAIL_MESSAGE_LIMIT);
  const start = named === undefined ? newest : Math.min(newest, all.indexOf(named));
  const shown = all.slice(start, start + MAIL_MESSAGE_LIMIT).map(({ id }) => id);
  const messages = queryThreadMessages(context, thread, new Set(shown));
  return {
    kind: "mail",
    id: inbox?.id ?? thread.storedId,
    accountId: thread.accountId,
    title: thread.subject,
    inInbox: inbox?.state === "open",
    earlierMessagesLeftOut: start,
    laterMessagesLeftOut: newest - start || undefined,
    messages: messages.map((message) => ({
      from: `${message.senderName} <${message.senderEmail}>`,
      to: message.to.map(writeMailPerson),
      cc: message.cc.map(writeMailPerson),
      at: formatLocalIso(message.createdAt),
      text: message.bodyParagraphs.join("\n\n"),
      notFullyDownloaded:
        message.isPartial || message.attachments.some((attachment) => !attachment.isDownloaded)
          ? true
          : undefined,
      attachments: message.attachments.map((attachment) => attachment.name),
    })),
  };
}

function readStoredItem(
  db: DatabaseSync,
  accounts: AccountFilter,
  item: ItemRow,
): ScopedItem | undefined {
  if (item.source === "mail") {
    return readMailThread(db, {
      storedId: shownMessageId(item),
      threadId: item.thread_id,
      accountId: item.account_id,
      subject: item.subject,
    });
  }
  if (isChatSource(item.source)) {
    return readChat(db, accounts, {
      containerId: item.container_id ?? "",
      aroundMs: item.created_at,
    });
  }
  const base = { id: item.id, accountId: item.account_id, title: item.subject };
  if (item.source === "notes") {
    const note = queryNoteBody(db, item.thread_id);
    if (note?.locked === true) return undefined;
    const text = note?.bodyText ?? item.snippet;
    return { kind: "note", ...base, text, updatedAt: formatLocalIso(item.created_at) };
  }
  if (item.source !== "reminders") return undefined;
  const reminder = sqlGet<{
    readonly list_name: string;
    readonly due_at: number | null;
    readonly is_all_day: number;
    readonly completed: number;
  }>(
    db,
    `SELECT list_name, due_at, is_all_day, completed FROM reminders_index WHERE id = ?`,
    item.thread_id,
  );
  const dueAt = reminder?.due_at ?? undefined;
  const allDay = reminder?.is_all_day === 1;
  return {
    kind: "reminder",
    ...base,
    list: reminder?.list_name,
    dueAt:
      dueAt === undefined ? undefined : formatLocalIso(resolveDueTime({ dueAt, isAllDay: allDay })),
    allDay,
    completed: reminder?.completed === 1,
  };
}

function findStoredItem(
  db: DatabaseSync,
  accounts: AccountFilter,
  ids: ReadonlyArray<string>,
): ItemRow | undefined {
  return sqlGet<ItemRow>(
    db,
    `SELECT id, account_id, source, thread_id, container_id, created_at, subject, snippet,
            external_id, global_key, sender_email
     FROM items WHERE id IN (${ids.map(() => "?").join(", ")}) AND ${accounts.sql} LIMIT 1`,
    ...ids,
    ...accounts.ids,
  );
}

function readInboxEntry(
  db: DatabaseSync,
  accounts: AccountFilter,
  id: string,
): ScopedItem | undefined {
  const entry = sqlGet<{
    readonly id: string;
    readonly account_id: string;
    readonly kind: string;
    readonly target_id: string;
    readonly thread_id: string;
    readonly channel_id: string | null;
    readonly title: string;
    readonly snippet: string;
    readonly arrived_at: number;
  }>(
    db,
    `SELECT id, account_id, kind, target_id, thread_id, channel_id, title, snippet, arrived_at
     FROM inbox_items WHERE id = ? AND ${accounts.sql}`,
    id,
    ...accounts.ids,
  );
  if (entry === undefined) return undefined;
  if (entry.kind === "mail") {
    return readMailThread(db, {
      storedId: entry.id,
      threadId: entry.thread_id,
      accountId: entry.account_id,
      subject: entry.title,
    });
  }
  if (entry.kind === "calendar") return findEvent(db, accounts, entry.target_id);
  const isInHiddenChat =
    entry.channel_id !== null &&
    !queryIncludedChatIds(db, accounts.ids, [entry.channel_id]).has(entry.channel_id);
  if (isInHiddenChat) return undefined;
  if (entry.kind === "agent") {
    return {
      kind: "draft",
      id: entry.id,
      accountId: entry.account_id,
      title: entry.title,
      text: entry.snippet,
    };
  }
  if (entry.channel_id !== null) {
    return readChat(db, accounts, { containerId: entry.channel_id, aroundMs: entry.arrived_at });
  }
  const item = findStoredItem(db, accounts, [entry.target_id, `item-${entry.thread_id}`]);
  return item === undefined ? undefined : readStoredItem(db, accounts, item);
}

/** Opens any id returned by the inbox, search, chat or calendar lists, or nothing when out of reach. */
export function readScopedItem(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  id: string,
): ScopedItem | undefined {
  const accounts = filterAccounts(accountIds);
  const item = findStoredItem(db, accounts, [findNamedItemId(db, id) ?? id]);
  if (item !== undefined) return readStoredItem(db, accounts, item);
  const mail = findFolderMail(db, accountIds, id);
  if (mail !== undefined) return readMailThread(db, { ...mail, storedId: mail.messageId });
  return (
    readInboxEntry(db, accounts, id) ??
    findEvent(db, accounts, id) ??
    readChat(db, accounts, { containerId: id, aroundMs: Number.MAX_SAFE_INTEGER })
  );
}
