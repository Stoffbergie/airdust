// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { isChatSource } from "@airdust/shared/chatSources";

import { shownMessageId, type StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { queryMessageFiles } from "./chatFiles.ts";
import { findFolderMail } from "./FolderMailQuery.ts";
import { findNamedItemId } from "./OpenedItemQuery.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { resolveDueTime } from "./reminderDue.ts";
import { queryIncludedChatIds } from "./scopedChats.ts";
import { findEvent } from "./ScopedEvents.ts";
import {
  type AccountFilter,
  filterAccounts,
  formatLocalIso,
  type ReadRequest,
  type ScopedItem,
} from "./ScopedItem.ts";
import { readMailThread } from "./ScopedMailThread.ts";
import type { Page } from "./scopedPages.ts";
import { queryNoteBody } from "./SnapshotExtrasQuery.ts";

const CHAT_MESSAGE_LIMIT = 40;

interface ItemRow extends StoredMailIdentity {
  readonly id: string;
  readonly source: string;
  readonly thread_id: string;
  readonly container_id: string | null;
  readonly subject: string;
  readonly snippet: string;
}

interface ChatMessageRow {
  readonly id: string;
  readonly sender_name: string;
  readonly created_at: number;
  readonly snippet: string;
  readonly parent_item_id: string | null;
}

function describeChatMessage(db: DatabaseSync, message: ChatMessageRow): Record<string, unknown> {
  const files = queryMessageFiles(db, message.id).map(({ name }) => name);
  return {
    id: message.id,
    from: message.sender_name,
    at: formatLocalIso(message.created_at),
    text: message.snippet,
    replyTo: message.parent_item_id ?? undefined,
    attachments: files.length > 0 ? files : undefined,
  };
}

function readChat(
  db: DatabaseSync,
  accounts: AccountFilter,
  target: {
    readonly containerId: string;
    readonly aroundMs: number;
    readonly request: ReadRequest;
  },
): ScopedItem | undefined {
  const container = sqlGet<{ readonly account_id: string; readonly name: string }>(
    db,
    `SELECT account_id, name FROM containers WHERE id = ? AND is_included = 1 AND ${accounts.sql}`,
    target.containerId,
    ...accounts.ids,
  );
  if (container === undefined) return undefined;
  const { offset = 0, limit = CHAT_MESSAGE_LIMIT } = target.request;
  const readMessages = (condition: string, page: Page) =>
    sqlAll<ChatMessageRow>(
      db,
      `SELECT id, sender_name, created_at, snippet, parent_item_id FROM items
       WHERE container_id = ? AND +account_id = ? AND created_at ${condition} LIMIT ? OFFSET ?`,
      target.containerId,
      container.account_id,
      target.aroundMs,
      page.limit + 1,
      page.offset,
    );
  const mostLater = offset === 0 ? Math.floor(limit / 4) : 0;
  const later = readMessages("> ? ORDER BY created_at ASC, rowid DESC", {
    offset: 0,
    limit: mostLater,
  });
  const shownLater = later.slice(0, mostLater);
  const mostEarlier = limit - shownLater.length;
  const earlier = readMessages("<= ? ORDER BY created_at DESC, rowid ASC", {
    offset,
    limit: mostEarlier,
  });
  const messages = [...earlier.slice(0, mostEarlier).reverse(), ...shownLater];
  return {
    kind: "chat",
    id: target.containerId,
    accountId: container.account_id,
    title: container.name,
    hasEarlierMessages: earlier.length > mostEarlier,
    hasLaterMessages: offset > 0 || later.length > mostLater,
    nextOffset: earlier.length > mostEarlier ? offset + mostEarlier : undefined,
    messages: messages.map((message) => describeChatMessage(db, message)),
  };
}

function readStoredItem(
  db: DatabaseSync,
  accounts: AccountFilter,
  { item, request }: { readonly item: ItemRow; readonly request: ReadRequest },
): ScopedItem | undefined {
  if (item.source === "mail") {
    return readMailThread(
      db,
      {
        storedId: shownMessageId(item),
        threadId: item.thread_id,
        accountId: item.account_id,
        subject: item.subject,
      },
      request,
    );
  }
  if (isChatSource(item.source)) {
    return readChat(db, accounts, {
      containerId: item.container_id ?? "",
      aroundMs: item.created_at,
      request,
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
  { id, request }: { readonly id: string; readonly request: ReadRequest },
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
    return readMailThread(
      db,
      {
        storedId: entry.id,
        threadId: entry.thread_id,
        accountId: entry.account_id,
        subject: entry.title,
      },
      request,
    );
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
    return readChat(db, accounts, {
      containerId: entry.channel_id,
      aroundMs: entry.arrived_at,
      request,
    });
  }
  const item = findStoredItem(db, accounts, [entry.target_id, `item-${entry.thread_id}`]);
  return item === undefined ? undefined : readStoredItem(db, accounts, { item, request });
}

/** Opens any id returned by the inbox, search, chat or calendar lists, or nothing when out of reach. */
export function readScopedItem(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  request: ReadRequest,
): ScopedItem | undefined {
  const { id } = request;
  const accounts = filterAccounts(accountIds);
  const item = findStoredItem(db, accounts, [findNamedItemId(db, id) ?? id]);
  if (item !== undefined) return readStoredItem(db, accounts, { item, request });
  const mail = findFolderMail(db, accountIds, id);
  if (mail !== undefined) return readMailThread(db, { ...mail, storedId: mail.messageId }, request);
  return (
    readInboxEntry(db, accounts, { id, request }) ??
    findEvent(db, accounts, id) ??
    readChat(db, accounts, { containerId: id, aroundMs: Number.MAX_SAFE_INTEGER, request })
  );
}
