import type { DatabaseSync } from "node:sqlite";

import type { InboxItemKind, SourceKind } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import { IS_SILENT_POST_SQL } from "../../chat/store/list/chatNotify.ts";
import { findUnreadForPerson } from "../../chat/store/list/unreadForPerson.ts";
import { queryOwnMailAddresses } from "../../mail/store/ownMail.ts";
import { CAME_AT_SQL, IS_IN_INBOX_SQL } from "./InboxQueries.ts";

interface NewsRowSql {
  readonly id: string;
  readonly account_id: string;
  readonly source: SourceKind;
  readonly kind: InboxItemKind;
  readonly target_id: string;
  readonly thread_id: string;
  readonly channel_id: string | null;
  readonly container_kind: string | null;
  readonly sender: string;
  readonly sender_email: string | null;
  readonly title: string;
  readonly time_label: string;
  readonly snippet: string;
  readonly unread: number;
  readonly is_self: number;
  readonly woke_at: number | null;
  readonly came_at: number;
  readonly is_silent_post: number;
}

/** An open inbox item, with what a notification says about it. */
export interface InboxNews {
  readonly id: string;
  readonly accountId: string;
  readonly source: SourceKind;
  readonly kind: InboxItemKind;
  readonly targetId: string;
  readonly threadId: string;
  readonly channelId: string | undefined;
  /** In a channel, where a reply starts a thread, and not in a chat between people. */
  readonly isInChannel: boolean;
  readonly sender: string;
  readonly title: string;
  /** The day of an invite. */
  readonly dayLabel: string;
  readonly snippet: string;
  /** For mail, whether the newest one is: one that was read elsewhere is no news. */
  readonly isUnread: boolean;
  readonly isOwn: boolean;
  /** When it came in, or came back from a snooze. The start of the event for an invite. */
  readonly cameAtMs: number;
  readonly hasWoken: boolean;
}

/** A post makes no sound, but what was meant for the person before it and is unread still does. */
function readHeardRow(db: DatabaseSync, row: NewsRowSql): NewsRowSql | undefined {
  const hasWoken = row.woke_at === row.came_at;
  if (row.is_silent_post !== 1 || hasWoken || row.channel_id === null) return row;
  const heard = findUnreadForPerson(db, row.channel_id);
  return heard && { ...row, ...heard, unread: 1, is_self: 0 };
}

/** Reads the open inbox items that came in or came back after `fromMs`, and those named in `ids`. */
export function queryInboxNews(
  db: DatabaseSync,
  { fromMs, ids }: { readonly fromMs: number; readonly ids: ReadonlyArray<string> },
): ReadonlyArray<InboxNews> {
  const ownAddresses = queryOwnMailAddresses(db);
  const rows = sqlAll<NewsRowSql>(
    db,
    `SELECT *, ${CAME_AT_SQL} AS came_at FROM (
       SELECT i.id, i.account_id, i.source, i.kind, i.target_id, i.thread_id, i.channel_id,
              i.sender, i.title, i.time_label, i.snippet, i.arrived_at, t.woke_at, it.sender_email,
              i.unread AND (i.kind != 'mail' OR IFNULL(it.flags_mask & 1, 1)) AS unread,
              c.kind AS container_kind,
              i.kind != 'channel' AND COALESCE(it.flags_mask & 8, 0) != 0 AS is_self,
              IFNULL(${IS_SILENT_POST_SQL}, 0) AS is_silent_post
       FROM inbox_items i JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
       LEFT JOIN local_triage_intent t ON t.inbox_id = i.id
       LEFT JOIN items it ON it.id = i.target_id AND it.account_id = i.account_id
       LEFT JOIN containers c ON c.id = i.channel_id
       WHERE i.state = 'open'
         AND (i.id IN (SELECT value FROM json_each(?))
           OR MAX(i.arrived_at, IFNULL(t.woke_at, 0)) > ?)
         AND ${IS_IN_INBOX_SQL}
     ) ORDER BY came_at`,
    JSON.stringify(ids),
    fromMs,
  );
  const heardRows = rows.flatMap((row) => readHeardRow(db, row) ?? []);
  return heardRows.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    source: row.source,
    kind: row.kind,
    targetId: row.target_id,
    threadId: row.thread_id,
    channelId: row.channel_id ?? undefined,
    isInChannel: row.container_kind === "channel",
    sender: row.sender,
    title: row.title,
    dayLabel: row.time_label,
    snippet: row.snippet,
    isUnread: row.unread === 1,
    isOwn: row.is_self === 1 || ownAddresses.has(row.sender_email?.toLowerCase() ?? ""),
    cameAtMs: row.came_at,
    hasWoken: row.woke_at === row.came_at,
  }));
}

/** Names every invite Airdust has, also those that were put away. */
export function queryInviteIds(db: DatabaseSync): ReadonlyArray<string> {
  const rows = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM inbox_items WHERE kind = 'calendar'`,
  );
  return rows.map((row) => row.id);
}
