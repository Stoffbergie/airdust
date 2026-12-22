// @effect-diagnostics globalDate:off
import type { AvatarTint } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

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

function buildChatInboxId(containerId: string): string {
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
}

function resolveChatZeroCutoffMs(store: StoreDb, source: "teams" | "slack"): number | undefined {
  const configs = querySourceConfigs(store.db);
  const startMode = source === "teams" ? configs.teams.startMode : configs.slack.startMode;
  if (startMode !== "zero") return undefined;
  const key = `chat_zero_watermark:${source}`;
  const row = sqlGet<{ readonly config_json: string }>(
    store.db,
    `SELECT config_json FROM source_settings WHERE id = ?`,
    key,
  );
  if (row !== undefined) {
    const parsed = Number(row.config_json);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const now = Date.now();
  store.db
    .prepare(
      `INSERT INTO source_settings(id, config_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    )
    .run(key, String(now), now);
  return now;
}

function pickLatestQualifying(
  candidates: ReadonlyArray<ChatInboxCandidate>,
  containerKind: "channel" | "dm",
  cutoffMs: number | undefined,
): ChatInboxCandidate | undefined {
  let latest: ChatInboxCandidate | undefined;
  for (const cand of candidates) {
    if (cand.isSelf) continue;
    if (containerKind !== "dm" && !cand.isMention) continue;
    if (cutoffMs !== undefined && cand.createdAtMs <= cutoffMs) continue;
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
       ) VALUES (?, ?, ?, ?, 'channel', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, 0)`,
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
           state = 'open', unread = 1, rev = rev + 1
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
      args.inboxId,
    );
}

/** Stops an inbox row from quoting a message its author deleted. */
export function markProjectedChatMessageDeleted(
  store: StoreDb,
  containerId: string,
  itemId: string,
): void {
  store.db
    .prepare(
      `UPDATE inbox_items
       SET rev = rev + 1,
           snippet = CASE target_id WHEN ?1 THEN 'Message deleted' ELSE snippet END
       WHERE id = ?2`,
    )
    .run(itemId, buildChatInboxId(containerId));
}

function refreshProjectedSnippet(
  store: StoreDb,
  inboxId: string,
  candidates: ReadonlyArray<ChatInboxCandidate>,
  targetId: string,
): void {
  const shown = candidates.find((candidate) => candidate.itemId === targetId);
  if (shown === undefined) return;
  store.db
    .prepare(`UPDATE inbox_items SET snippet = ?1, rev = rev + 1 WHERE id = ?2 AND snippet != ?1`)
    .run(shown.bodyText.slice(0, SNIPPET_LENGTH), inboxId);
}

function refreshChatInboxLabels(
  store: StoreDb,
  inboxId: string,
  existing: {
    readonly arrived_at: number;
    readonly time_label: string;
    readonly group_label: string;
  },
  nowMs: number,
): void {
  const { timeLabel, groupLabel } = formatInboxTimeLabel(existing.arrived_at, nowMs);
  if (timeLabel === existing.time_label && groupLabel === existing.group_label) return;
  store.db
    .prepare(`UPDATE inbox_items SET time_label = ?, group_label = ? WHERE id = ?`)
    .run(timeLabel, groupLabel, inboxId);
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
    readonly time_label: string;
    readonly group_label: string;
  }>(
    store.db,
    `SELECT target_id, arrived_at, time_label, group_label FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  const cutoffMs = resolveChatZeroCutoffMs(store, args.source);
  const latest = pickLatestQualifying(args.candidates, args.containerKind, cutoffMs);
  const nowMs = Date.now();
  const hasNewer = latest !== undefined && latest.createdAtMs > (existing?.arrived_at ?? 0);
  if (existing !== undefined && (!hasNewer || latest.itemId === existing.target_id)) {
    refreshProjectedSnippet(store, inboxId, args.candidates, existing.target_id);
    refreshChatInboxLabels(store, inboxId, existing, nowMs);
    return;
  }
  if (latest === undefined) return;
  const { timeLabel, groupLabel } = formatInboxTimeLabel(latest.createdAtMs, nowMs);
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
  updateChatInboxRow(store, { inboxId, title, snippet, timeLabel, groupLabel, latest });
}

/** Counts the replies stored under each message. Slack also sends a count, Teams does not. */
export function refreshContainerReplyCounts(store: StoreDb, containerId: string): void {
  store.db
    .prepare(
      `UPDATE items
       SET reply_count = MAX(
         CASE source WHEN 'teams' THEN 0 ELSE reply_count END,
         (SELECT count(*) FROM items c WHERE c.parent_item_id = items.id)
       )
       WHERE container_id = ? AND parent_item_id IS NULL`,
    )
    .run(containerId);
}
