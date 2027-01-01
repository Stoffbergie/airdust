// @effect-diagnostics globalDate:off
import type { ChatSourceId } from "@airdust/contracts";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { querySourceConfigs } from "../agents/store/drafts/AgentDraftQueries.ts";
import {
  noteInboxRowLeft,
  readChatContainerMeta,
  readRowMessageMs,
  updateChatContainerMeta,
} from "../chat/list/chatContainerMeta.ts";
import { buildChatFileNamesSql } from "../chat/messages/chatFileNames.ts";
import { markThreadRepliesRead } from "../chat/reading/chatReadMarks.ts";
import { readDefaultNotifyRule } from "../chat/store/list/chatNotify.ts";
import { IS_THREAD_REPLY_SQL, READ_FLAG, SELF_FLAG } from "../chat/store/list/shownInChannel.ts";
import {
  type ChatInboxCandidate,
  type ChatInboxRow,
  dropDoneMessages,
  pickInboxMessage,
  type ShownInChatRow,
} from "./chatInboxCandidates.ts";

const SNIPPET_LENGTH = 180;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Builds the id of the one inbox row a conversation has. */
export function buildChatInboxId(containerId: string): string {
  return `chat-inbox:${containerId}`;
}

function localMidnightMs(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function formatInboxTimeLabel(
  ts: number,
  nowMs: number,
): { readonly timeLabel: string; readonly groupLabel: string } {
  const diffDays = Math.round((localMidnightMs(nowMs) - localMidnightMs(ts)) / 86_400_000);
  const d = new Date(ts);
  const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (diffDays <= 0) return { timeLabel: hhmm, groupLabel: "Today" };
  if (diffDays === 1) return { timeLabel: "Yesterday", groupLabel: "Yesterday" };
  const dateLabel = `${String(d.getDate())} ${SHORT_MONTHS[d.getMonth()] ?? "Dec"}`;
  return { timeLabel: dateLabel, groupLabel: "Earlier" };
}

/**
 * Reads when a source or one of its accounts was first synced. For an account an older version
 * synced, that is its newest stored message; for one never synced it is now.
 */
export function readConnectedAtMs(store: StoreDb, sourceOrAccountId: string): number {
  const key = `chat_zero_watermark:${sourceOrAccountId}`;
  const row = sqlGet<{ readonly config_json: string }>(
    store.db,
    `SELECT config_json FROM source_settings WHERE id = ?`,
    key,
  );
  const stored = Number(row?.config_json ?? 0);
  if (stored > 0) return stored;
  const now = Date.now();
  const newest = sqlGet<{ readonly ms: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS ms FROM items WHERE account_id = ?`,
    sourceOrAccountId,
  );
  const connectedAtMs = newest?.ms ?? now;
  store.db
    .prepare(
      `INSERT INTO source_settings(id, config_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    )
    .run(key, String(connectedAtMs), now);
  return connectedAtMs;
}

/** Reads up to where a conversation counts as read when its provider does not say. */
export function readAssumedReadMs(store: StoreDb, accountId: string, containerId: string): number {
  const unreadRow = sqlGet<{ readonly arrived_at: number }>(
    store.db,
    `SELECT arrived_at FROM inbox_items WHERE id = ? AND unread = 1 AND state != 'settled'`,
    buildChatInboxId(containerId),
  );
  const connectedAtMs = readConnectedAtMs(store, accountId);
  return Math.min(connectedAtMs, (unreadRow?.arrived_at ?? Infinity) - 1);
}

function insertChatInboxRow(
  store: StoreDb,
  args: {
    readonly inboxId: string;
    readonly source: ChatSourceId;
    readonly accountId: string;
    readonly accountLabel: string;
    readonly containerId: string;
    readonly title: string;
    readonly snippet: string;
    readonly timeLabel: string;
    readonly groupLabel: string;
    readonly latest: ShownInChatRow;
  },
): void {
  store.db
    .prepare(
      `INSERT INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, channel_id,
         sender, title, snippet, time_label, group_label, arrived_at, initials, tint,
         state, unread, flagged
       ) VALUES (?, ?, ?, ?, 'channel', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, 0)`,
    )
    .run(
      args.inboxId,
      args.accountId,
      args.accountLabel,
      args.source,
      args.latest.itemId,
      args.latest.threadId,
      args.containerId,
      args.latest.senderName,
      args.title,
      args.snippet,
      args.timeLabel,
      args.groupLabel,
      args.latest.createdAtMs,
      args.latest.senderInitials,
      args.latest.senderTint,
      args.latest.isUnread ? 1 : 0,
    );
}

function updateChatInboxRow(
  store: StoreDb,
  args: {
    readonly inboxId: string;
    readonly title: string;
    readonly snippet: string;
    readonly timeLabel: string;
    readonly groupLabel: string;
    readonly latest: ShownInChatRow;
  },
): void {
  store.db
    .prepare(
      `UPDATE inbox_items
       SET target_id = ?, thread_id = ?, sender = ?, title = ?, snippet = ?,
           time_label = ?, group_label = ?, arrived_at = ?, initials = ?, tint = ?,
           state = 'open', unread = ?, rev = rev + 1
       WHERE id = ?`,
    )
    .run(
      args.latest.itemId,
      args.latest.threadId,
      args.latest.senderName,
      args.title,
      args.snippet,
      args.timeLabel,
      args.groupLabel,
      args.latest.createdAtMs,
      args.latest.senderInitials,
      args.latest.senderTint,
      args.latest.isUnread ? 1 : 0,
      args.inboxId,
    );
}

/**
 * Shows the current names and text of its message in a conversation's inbox row, except of a
 * reaction.
 */
export function refreshChatInboxRow(store: StoreDb, containerId: string): void {
  const title = `CASE c.kind WHEN 'dm' THEN c.name ELSE '#' || c.name END`;
  const text = `COALESCE(NULLIF(i.snippet, ''),
    ${buildChatFileNamesSql("i.id")})`;
  const snippet = `COALESCE(substr(${text}, 1, ${String(SNIPPET_LENGTH)}), inbox_items.snippet)`;
  store.db
    .prepare(
      `UPDATE inbox_items
       SET sender = i.sender_name, initials = i.sender_initials, tint = i.sender_tint,
           title = ${title}, snippet = ${snippet}, rev = rev + 1
       FROM items i JOIN containers c ON c.id = i.container_id
       WHERE inbox_items.id = ? AND i.id = inbox_items.target_id
         AND (i.flags_mask & ${String(SELF_FLAG)}) = 0
         AND (inbox_items.sender, inbox_items.title, inbox_items.snippet)
             IS NOT (i.sender_name, ${title}, ${snippet})`,
    )
    .run(buildChatInboxId(containerId));
}

/** Moves chat rows from "Today" to "Yesterday" and on, and returns whether any moved. */
export function refreshChatInboxLabels(store: StoreDb): boolean {
  const rows = sqlAll<{
    readonly id: string;
    readonly arrived_at: number;
    readonly time_label: string;
    readonly group_label: string;
  }>(
    store.db,
    `SELECT id, arrived_at, time_label, group_label FROM inbox_items WHERE id LIKE 'chat-inbox:%'`,
  );
  const nowMs = Date.now();
  let changed = false;
  for (const row of rows) {
    const { timeLabel, groupLabel } = formatInboxTimeLabel(row.arrived_at, nowMs);
    if (timeLabel === row.time_label && groupLabel === row.group_label) continue;
    store.db
      .prepare(`UPDATE inbox_items SET time_label = ?, group_label = ? WHERE id = ?`)
      .run(timeLabel, groupLabel, row.id);
    changed = true;
  }
  return changed;
}

/**
 * Marks a conversation's inbox row read once its message has been read, wherever that happened. A
 * reply in a thread is read once it is marked so, because the conversation may not have shown it. A
 * reaction to a reply of the person is read once that thread was open.
 */
export function markChatInboxRead(
  store: StoreDb,
  containerId: string,
  readUpToMs: number,
): boolean {
  const result = store.db
    .prepare(
      `UPDATE inbox_items SET unread = 0
       WHERE id = ? AND unread = 1
         AND IFNULL((SELECT (i.flags_mask & ${String(READ_FLAG | SELF_FLAG)}) = ${String(READ_FLAG)}
                     FROM items i
                     WHERE i.id = inbox_items.target_id AND ${IS_THREAD_REPLY_SQL}),
                    arrived_at <= ?)`,
    )
    .run(buildChatInboxId(containerId), readUpToMs);
  return Number(result.changes) > 0;
}

/** Marks the mentions in a thread read, and the inbox row of its conversation when it shows one. */
export function markChatThreadRead(store: StoreDb, containerId: string, parentId: string): boolean {
  const result = store.db
    .prepare(`UPDATE inbox_items SET unread = 0 WHERE id = ? AND unread = 1 AND thread_id = ?`)
    .run(buildChatInboxId(containerId), parentId);
  const isRowRead = Number(result.changes) > 0;
  if (isRowRead) updateChatContainerMeta(store, containerId, { keptUnreadAtMs: undefined });
  const isChanged = markThreadRepliesRead(store, containerId, parentId) || isRowRead;
  if (isChanged) store.bumpRevision();
  return isChanged;
}

/** Takes messages from before the source was connected out of the inbox. */
export function settleChatBacklog(store: StoreDb, source: ChatSourceId): void {
  store.db
    .prepare(
      `UPDATE inbox_items SET state = 'settled'
       WHERE id LIKE 'chat-inbox:%' AND source = ? AND state = 'open' AND arrived_at <= ?`,
    )
    .run(source, readConnectedAtMs(store, source));
  store.bumpRevision();
}

/** The conversation an inbox row is for. */
export interface ChatOfInboxRow {
  readonly source: ChatSourceId;
  readonly accountId: string;
  readonly accountLabel: string;
  readonly containerId: string;
  readonly containerKind: "channel" | "dm";
  readonly containerName: string;
}

/** Reads the inbox row of a conversation, if it has one. */
export function readChatInboxRow(store: StoreDb, containerId: string): ChatInboxRow | undefined {
  return sqlGet<ChatInboxRow>(
    store.db,
    `SELECT target_id, arrived_at, unread, state FROM inbox_items WHERE id = ?`,
    buildChatInboxId(containerId),
  );
}

/** Has the inbox row of a conversation show this, and adds the row when there is none. */
export function showInChatInboxRow(
  store: StoreDb,
  chat: ChatOfInboxRow,
  latest: ShownInChatRow,
): void {
  const inboxId = buildChatInboxId(chat.containerId);
  const { timeLabel, groupLabel } = formatInboxTimeLabel(latest.createdAtMs, Date.now());
  const title = chat.containerKind === "dm" ? chat.containerName : `#${chat.containerName}`;
  const snippet = Array.from(latest.bodyText).slice(0, SNIPPET_LENGTH).join("");
  const shown = { inboxId, title, snippet, timeLabel, groupLabel };
  if (readChatInboxRow(store, chat.containerId) === undefined) {
    insertChatInboxRow(store, { ...chat, ...shown, latest });
    return;
  }
  const isKeptUnread = noteInboxRowLeft(store, chat.containerId, inboxId);
  const next = { ...latest, isUnread: latest.isUnread || isKeptUnread };
  updateChatInboxRow(store, { ...shown, latest: next });
}

/** Brings the latest message the person wants to see of a conversation into the inbox. */
export function projectChatConversationToInbox(
  store: StoreDb,
  args: ChatOfInboxRow & { readonly candidates: ReadonlyArray<ChatInboxCandidate> },
): boolean {
  const existing = readChatInboxRow(store, args.containerId);
  const meta = readChatContainerMeta(store, args.containerId);
  const latest = pickInboxMessage(dropDoneMessages(store, args, { row: existing, meta }), {
    connectedAtMs: readConnectedAtMs(store, args.source),
    bringUnread: querySourceConfigs(store.db)[args.source].startMode === "unread",
    notify: meta.notify,
    defaultRule: readDefaultNotifyRule(store.db, args.containerId),
  });
  if (
    latest === undefined ||
    latest.createdAtMs <= readRowMessageMs(meta, existing?.arrived_at ?? 0) ||
    latest.itemId === existing?.target_id
  ) {
    refreshChatInboxRow(store, args.containerId);
    return false;
  }
  showInChatInboxRow(store, args, latest);
  return true;
}
