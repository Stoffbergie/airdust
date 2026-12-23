// @effect-diagnostics globalDate:off
import type { AvatarTint } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import { IS_THREAD_REPLY_SQL, READ_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { noteInboxRowLeft, updateChatContainerMeta } from "./chatContainerMeta.ts";
import { markThreadRepliesRead } from "./chatReadMarks.ts";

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

/** Input message candidate for Unified Inbox chat projection. */
export interface ChatInboxCandidate {
  readonly itemId: string;
  readonly threadId: string;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly bodyText: string;
  readonly isMention: boolean;
  readonly isSelf: boolean;
  readonly isUnread: boolean;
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

function pickLatestQualifying(
  candidates: ReadonlyArray<ChatInboxCandidate>,
  containerKind: "channel" | "dm",
  start: { readonly connectedAtMs: number; readonly bringUnread: boolean },
): ChatInboxCandidate | undefined {
  let latest: ChatInboxCandidate | undefined;
  for (const cand of candidates) {
    if (cand.isSelf) continue;
    if (containerKind !== "dm" && !cand.isMention) continue;
    const isBacklog = cand.createdAtMs <= start.connectedAtMs;
    if (isBacklog && !(start.bringUnread && cand.isUnread)) continue;
    if (latest === undefined || cand.createdAtMs > latest.createdAtMs) latest = cand;
  }
  return latest;
}

function insertChatInboxRow(
  store: StoreDb,
  args: {
    readonly inboxId: string;
    readonly source: "teams" | "slack";
    readonly accountId: string;
    readonly accountLabel: string;
    readonly containerId: string;
    readonly title: string;
    readonly snippet: string;
    readonly timeLabel: string;
    readonly groupLabel: string;
    readonly latest: ChatInboxCandidate;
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
    readonly latest: ChatInboxCandidate;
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

/** Shows the current names and text of its message in a conversation's inbox row. */
export function refreshChatInboxRow(store: StoreDb, containerId: string): void {
  const title = `CASE c.kind WHEN 'dm' THEN c.name ELSE '#' || c.name END`;
  const snippet = `CASE i.snippet WHEN '' THEN inbox_items.snippet
                   ELSE substr(i.snippet, 1, ${String(SNIPPET_LENGTH)}) END`;
  store.db
    .prepare(
      `UPDATE inbox_items
       SET sender = i.sender_name, initials = i.sender_initials, tint = i.sender_tint,
           title = ${title}, snippet = ${snippet}, rev = rev + 1
       FROM items i JOIN containers c ON c.id = i.container_id
       WHERE inbox_items.id = ? AND i.id = inbox_items.target_id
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
 * Marks a conversation's inbox row read once its message has been read, wherever that happened.
 * Leaves a reply alone that was not read yet, because the conversation may not have shown it.
 */
export function markChatInboxRead(
  store: StoreDb,
  containerId: string,
  readUpToMs: number,
): boolean {
  const result = store.db
    .prepare(
      `UPDATE inbox_items SET unread = 0
       WHERE id = ? AND unread = 1 AND arrived_at <= ?
         AND NOT EXISTS (SELECT 1 FROM items i
                         WHERE i.id = inbox_items.target_id AND ${IS_THREAD_REPLY_SQL}
                           AND (i.flags_mask & ${String(READ_FLAG)}) = 0)`,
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
export function settleChatBacklog(store: StoreDb, source: "teams" | "slack"): void {
  store.db
    .prepare(
      `UPDATE inbox_items SET state = 'settled'
       WHERE id LIKE 'chat-inbox:%' AND source = ? AND state = 'open' AND arrived_at <= ?`,
    )
    .run(source, readConnectedAtMs(store, source));
  store.bumpRevision();
}

/** Projects the latest incoming DM or `@mention` in a synced chat container into `inbox_items`. */
export function projectChatConversationToInbox(
  store: StoreDb,
  args: {
    readonly source: "teams" | "slack";
    readonly accountId: string;
    readonly accountLabel: string;
    readonly containerId: string;
    readonly containerKind: "channel" | "dm";
    readonly containerName: string;
    readonly candidates: ReadonlyArray<ChatInboxCandidate>;
  },
): void {
  const inboxId = buildChatInboxId(args.containerId);
  const existing = sqlGet<{
    readonly target_id: string;
    readonly arrived_at: number;
  }>(store.db, `SELECT target_id, arrived_at FROM inbox_items WHERE id = ?`, inboxId);
  const latest = pickLatestQualifying(args.candidates, args.containerKind, {
    connectedAtMs: readConnectedAtMs(store, args.source),
    bringUnread: querySourceConfigs(store.db)[args.source].startMode === "unread",
  });
  const hasNewer = latest !== undefined && latest.createdAtMs > (existing?.arrived_at ?? 0);
  if (existing !== undefined && (!hasNewer || latest.itemId === existing.target_id)) {
    refreshChatInboxRow(store, args.containerId);
    return;
  }
  if (latest === undefined) return;
  const { timeLabel, groupLabel } = formatInboxTimeLabel(latest.createdAtMs, Date.now());
  const title = args.containerKind === "dm" ? args.containerName : `#${args.containerName}`;
  const snippet = latest.bodyText.slice(0, SNIPPET_LENGTH);
  if (existing === undefined) {
    insertChatInboxRow(store, {
      inboxId,
      source: args.source,
      accountId: args.accountId,
      accountLabel: args.accountLabel,
      containerId: args.containerId,
      title,
      snippet,
      timeLabel,
      groupLabel,
      latest,
    });
    return;
  }
  const isKeptUnread = noteInboxRowLeft(store, args.containerId, inboxId);
  const next = { ...latest, isUnread: latest.isUnread || isKeptUnread };
  updateChatInboxRow(store, { inboxId, title, snippet, timeLabel, groupLabel, latest: next });
}
