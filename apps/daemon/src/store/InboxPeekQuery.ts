import type { DatabaseSync } from "node:sqlite";

import type { HoverPeekView } from "@airdust/contracts";

import { DM_UNREAD_SQL } from "./ChatListQuery.ts";
import { queryInvitePeek } from "./InvitePeekQuery.ts";
import { formatBytesLabel, parseJsonSafe, sqlGet } from "./queryRows.ts";
import { describeDue } from "./reminderDue.ts";

interface PeekInboxRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly target_id: string;
  readonly thread_id: string;
  readonly channel_id: string | null;
  readonly sender: string;
  readonly title: string;
  readonly snippet: string;
}

interface PeekClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

/** The first file that came with one message, without pictures that are part of its text. */
function readFile(db: DatabaseSync, itemId: string | undefined) {
  if (itemId === undefined) return undefined;
  const file = sqlGet<{ readonly filename: string; readonly size_bytes: number }>(
    db,
    `SELECT filename, size_bytes FROM attachments WHERE item_id = ? AND is_inline = 0
     ORDER BY rowid LIMIT 1`,
    itemId,
  );
  return file && { name: file.filename, sizeLabel: formatBytesLabel(file.size_bytes) };
}

function readMailPeek(db: DatabaseSync, row: PeekInboxRow): HoverPeekView {
  const shown =
    sqlGet<{ readonly id: string }>(
      db,
      `SELECT id FROM items WHERE id = ? AND account_id = ?`,
      row.target_id,
      row.account_id,
    ) ??
    sqlGet<{ readonly id: string }>(
      db,
      `SELECT id FROM items WHERE thread_id = ? AND account_id = ? AND (flags_mask & 8) = 0
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      row.thread_id,
      row.account_id,
    );
  return {
    kind: "mail",
    title: row.title,
    text: row.snippet,
    file: readFile(db, shown?.id),
  };
}

interface PeekMessage {
  readonly id: string;
  readonly sender_name: string;
  readonly snippet: string;
  readonly is_self: number;
  readonly reply_count: number;
}

/** The message that brought a conversation into the inbox, or the newest when it names none. */
function readMessage(
  db: DatabaseSync,
  row: PeekInboxRow,
  channelId: string,
): PeekMessage | undefined {
  const messages = `SELECT id, sender_name, snippet, (flags_mask & 8) != 0 AS is_self, reply_count
    FROM items WHERE account_id = ?`;
  if (row.target_id !== channelId) {
    return sqlGet<PeekMessage>(db, `${messages} AND id = ?`, row.account_id, row.target_id);
  }
  return sqlGet<PeekMessage>(
    db,
    `${messages} AND container_id = ? AND parent_item_id IS NULL ORDER BY created_at DESC LIMIT 1`,
    row.account_id,
    channelId,
  );
}

function readChannelPeek(
  db: DatabaseSync,
  row: PeekInboxRow,
  channelId: string,
): HoverPeekView | undefined {
  const message = readMessage(db, row, channelId);
  if (message === undefined) return undefined;
  const channel = sqlGet<{ readonly unread_count: number }>(
    db,
    `SELECT IIF(c.kind = 'dm', ${DM_UNREAD_SQL}, c.unread_count) AS unread_count
     FROM containers c LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id WHERE c.id = ?`,
    channelId,
  );
  return {
    kind: "channel",
    title: row.sender,
    author: message.is_self === 1 ? "You" : message.sender_name,
    text: message.snippet,
    file: readFile(db, message.id),
    replyCount: message.reply_count,
    unreadCount: channel?.unread_count ?? 0,
  };
}

function readDraftPeek(db: DatabaseSync, inboxId: string): HoverPeekView | undefined {
  const draft = sqlGet<{
    readonly to_json: string;
    readonly body_paragraphs_json: string;
    readonly closing_text: string;
    readonly claims_json: string;
  }>(
    db,
    `SELECT to_json, body_paragraphs_json, closing_text, claims_json FROM drafts WHERE inbox_id = ?`,
    inboxId,
  );
  if (draft === undefined) return undefined;
  const paragraphs = parseJsonSafe<Array<string>>(draft.body_paragraphs_json, []);
  const people = parseJsonSafe<Array<{ readonly name: string }>>(draft.to_json, []);
  const claims = parseJsonSafe<Array<{ readonly removed: boolean }>>(draft.claims_json, []);
  return {
    kind: "agent",
    text: [...paragraphs, draft.closing_text].join(" ").replace(/\s*\[\d+\]/g, ""),
    recipients: people.map(({ name }) => name),
    openClaimCount: claims.filter(({ removed }) => !removed).length,
  };
}

function readReminderPeek(db: DatabaseSync, row: PeekInboxRow, nowMs: number): HoverPeekView {
  const due = sqlGet<{ readonly due_at: number; readonly is_all_day: number }>(
    db,
    `SELECT due_at, is_all_day FROM reminders_index WHERE id = ? AND due_at IS NOT NULL`,
    row.thread_id,
  );
  return {
    kind: "reminder",
    title: row.title,
    listName: row.sender,
    note: row.snippet,
    dueLabel: due && describeDue({ dueAt: due.due_at, isAllDay: due.is_all_day === 1 }, nowMs),
  };
}

/** Reads what a row of the inbox says when the pointer rests on it. */
export function queryHoverPeek(
  db: DatabaseSync,
  inboxId: string,
  clock: PeekClock,
): HoverPeekView | undefined {
  const row = sqlGet<PeekInboxRow>(
    db,
    `SELECT id, account_id, kind, target_id, thread_id, channel_id, sender, title, snippet
     FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (row === undefined) return undefined;
  if (row.kind === "calendar") return queryInvitePeek(db, row.id, clock);
  if (row.kind === "agent") return readDraftPeek(db, row.id);
  if (row.kind === "reminder") return readReminderPeek(db, row, clock.nowMs);
  if (row.kind === "channel" && row.channel_id !== null) {
    return readChannelPeek(db, row, row.channel_id);
  }
  return readMailPeek(db, row);
}
