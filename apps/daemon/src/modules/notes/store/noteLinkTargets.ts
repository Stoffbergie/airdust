import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, NoteLinkTarget } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { DAY_MS, sqlAll } from "../../../store/queryRows.ts";
import { queryVisibleCalendarEvents } from "../../calendar/store/CalendarViewQuery.ts";
import { queryDirectMessages } from "../../chat/store/list/ChatListQuery.ts";
import { REPEATED_CHATS_SQL } from "../../chat/store/list/repeatedChats.ts";
import { shownMessageId } from "../../mail/store/mailIdentity.ts";
import { formatEventStart } from "../../search/searchScoring.ts";
import { foldText, matchesEverySearchTerm, parseSearchTerms } from "../../search/searchText.ts";

const MAX_MAILS = 3;
const MAX_CHATS = 3;
const MAX_MATCHING_CHATS = 4;
const MAX_EVENTS = 2;
const DAYS_AHEAD = 3;

interface LinkContext {
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: number;
}

interface DatedTarget {
  readonly atMs: number;
  readonly target: NoteLinkTarget & { readonly channelId: string };
}

interface RecentMailRow {
  readonly inbox_id: string;
  readonly title: string;
  readonly sender: string;
  readonly item_id: string | null;
  readonly external_id: string | null;
  readonly account_id: string;
  readonly global_key: string | null;
  readonly sender_email: string | null;
  readonly created_at: number | null;
}

/** Takes the newest chats, each of them once. */
function pickNewestChats(chats: ReadonlyArray<DatedTarget>): Array<NoteLinkTarget> {
  const byChannel = new Map<string, NoteLinkTarget>();
  for (const { target } of chats.toSorted((a, b) => b.atMs - a.atMs)) {
    if (!byChannel.has(target.channelId)) byChannel.set(target.channelId, target);
  }
  return [...byChannel.values()].slice(0, MAX_CHATS);
}

function queryRecentMails(db: DatabaseSync): Array<NoteLinkTarget> {
  const rows = sqlAll<RecentMailRow>(
    db,
    `SELECT inb.id AS inbox_id, inb.title, inb.sender, inb.account_id,
            it.id AS item_id, it.external_id, it.global_key, it.sender_email, it.created_at
     FROM inbox_items inb
     JOIN accounts a ON a.id = inb.account_id AND a.enabled = 1
     LEFT JOIN items it
       ON it.id = inb.target_id
       AND it.account_id = inb.account_id
       AND it.thread_id = inb.thread_id
     WHERE inb.state = 'open' AND inb.kind = 'mail'
     ORDER BY inb.arrived_at DESC
     LIMIT ?`,
    MAX_MAILS,
  );
  return rows.map((row): NoteLinkTarget => {
    const targetId =
      row.item_id !== null && row.external_id !== null && row.created_at !== null
        ? shownMessageId({
            id: row.item_id,
            external_id: row.external_id,
            account_id: row.account_id,
            global_key: row.global_key ?? "",
            sender_email: row.sender_email ?? "",
            created_at: row.created_at,
          })
        : row.inbox_id;
    return { source: "mail", name: row.title, hint: row.sender, targetId };
  });
}

function queryNextEvents(db: DatabaseSync, context: LinkContext): Array<NoteLinkTarget> {
  const { nowMs, mode } = context;
  const useUtc = mode === "local-fixtures";
  const seen = new Set<string>();
  const upcoming: Array<CalendarEventView> = [];
  const candidates = queryVisibleCalendarEvents(db, {
    ...context,
    rangeStartMs: nowMs,
    rangeEndMs: nowMs + DAYS_AHEAD * DAY_MS,
  })
    .filter((event) => !event.isCancelled && !event.isAllDay && event.startAt >= nowMs)
    .toSorted((a, b) => a.startAt - b.startAt);
  for (const event of candidates) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    upcoming.push(event);
    if (upcoming.length >= MAX_EVENTS) break;
  }
  return upcoming.map((event) => ({
    source: "calendar",
    name: event.title,
    hint: formatEventStart(event.startAt, false, nowMs, useUtc),
    targetId: event.id,
  }));
}

/** Chats that something is in the inbox from, also channels, which are not in the list of people. */
function queryInboxChats(db: DatabaseSync): Array<DatedTarget> {
  const rows = sqlAll<{
    readonly source: string;
    readonly channel_id: string;
    readonly name: string;
    readonly arrived_at: number;
  }>(
    db,
    `SELECT i.source, i.channel_id, c.name, MAX(i.arrived_at) AS arrived_at
     FROM inbox_items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     JOIN containers c
       ON c.id = i.channel_id AND c.account_id = i.account_id AND c.is_included = 1
     WHERE i.state = 'open' AND i.kind = 'channel' AND i.channel_id IS NOT NULL
       AND i.channel_id NOT IN (${REPEATED_CHATS_SQL})
     GROUP BY i.channel_id, i.source, c.name
     ORDER BY arrived_at DESC
     LIMIT ?`,
    MAX_CHATS,
  );
  return rows.flatMap(({ source, channel_id, name, arrived_at }): Array<DatedTarget> =>
    isChatSource(source)
      ? [{ atMs: arrived_at, target: { source, name, hint: "Chat", channelId: channel_id } }]
      : [],
  );
}

/** Direct and group chats whose name or workspace matches a search query. */
export function queryMatchingDirectChats(
  db: DatabaseSync,
  context: LinkContext,
  query: string,
): Array<NoteLinkTarget> {
  const terms = parseSearchTerms(query);
  if (terms.length === 0) return [];
  return queryDirectMessages(db, { nowMs: context.nowMs, useUtc: false })
    .filter((chat) => {
      if (chat.isRepeated) return false;
      const hay = foldText(`${chat.name}\n${chat.workspaceName}`);
      return matchesEverySearchTerm(hay, terms);
    })
    .slice(0, MAX_MATCHING_CHATS)
    .map(({ id, source, name, workspaceName }): NoteLinkTarget => ({
      source,
      name,
      hint: workspaceName || "Chat",
      channelId: id,
    }));
}

/** The newest mails and chats and the next events, to link to from a note. */
export function queryRecentLinkTargets(
  db: DatabaseSync,
  context: LinkContext,
): Array<NoteLinkTarget> {
  const mails = queryRecentMails(db);
  const people = queryDirectMessages(db, { nowMs: context.nowMs, useUtc: false })
    .filter((chat) => !chat.isRepeated)
    .map(({ id, source, name, lastMessage }) => ({
      atMs: lastMessage.atMs,
      target: { source, name, hint: "Chat", channelId: id },
    }));
  return [
    ...mails,
    ...pickNewestChats([...people, ...queryInboxChats(db)]),
    ...queryNextEvents(db, context),
  ];
}
