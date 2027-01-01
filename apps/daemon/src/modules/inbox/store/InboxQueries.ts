import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  InboxItemKind,
  InboxItemView,
  InboxTriageState,
  SourceKind,
} from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import { filterByIds, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import {
  QUIET_CHAT_SOURCES_SQL,
  SWITCHED_OFF_CHATS_SQL,
} from "../../accounts/store/SourceSwitches.ts";
import { findSenderAvatarUrl } from "../../chat/store/list/chatAvatars.ts";
import { IS_MORE_THAN_MENTIONS_WANTED_SQL } from "../../chat/store/list/chatNotify.ts";
import { REPEATED_CHATS_SQL } from "../../chat/store/list/repeatedChats.ts";
import {
  findPicturesFor,
  type FindPictureUrl,
  readPersonPictureUrl,
  readPictureUrls,
  SELF_PERSON,
} from "../../people/store/personPictures.ts";
import { readPersonPresenceForRow } from "../../presence/store/peoplePresence.ts";
import { type InboxRowSql, SHOWN_SELECT, STORED_SELECT } from "./inboxSelect.ts";

/** A listed row with the time it came. */
export interface ListedRowSql extends InboxRowSql {
  readonly came_at: number;
}

/** Kinds of items that show when they came, which is never later than now. */
export const KINDS_DATED_BY_ARRIVAL: ReadonlySet<string> = new Set(["mail", "channel", "agent"]);
const DATED_BY_ARRIVAL_SQL = [...KINDS_DATED_BY_ARRIVAL].map((kind) => `'${kind}'`).join(", ");
/** When a row came into the inbox, or came back from a snooze. */
export const CAME_AT_SQL = `CASE WHEN kind IN (${DATED_BY_ARRIVAL_SQL}, 'reminder')
  THEN MAX(arrived_at, IFNULL(woke_at, 0)) ELSE IFNULL(woke_at, arrived_at) END`;

function describeInboxTime(
  row: InboxRowSql,
  nowMs: number | undefined,
): { readonly group: string; readonly time: string } {
  if (nowMs === undefined) return { group: row.group_label, time: row.time_label };
  if (row.state === "snoozed" && row.snoozed_until !== null) {
    return {
      group: formatDayLabel(row.snoozed_until, nowMs),
      time: formatClock(row.snoozed_until),
    };
  }
  const wokeAt = row.state === "open" ? row.woke_at : null;
  if (KINDS_DATED_BY_ARRIVAL.has(row.kind)) {
    const shownAt = Math.min(nowMs, Math.max(row.arrived_at, wokeAt ?? 0));
    return { group: formatDayLabel(shownAt, nowMs), time: formatClock(shownAt) };
  }
  if (wokeAt !== null) {
    const cameAt = row.kind === "reminder" ? Math.max(row.arrived_at, wokeAt) : wokeAt;
    return { group: formatDayLabel(cameAt, nowMs), time: row.time_label };
  }
  return { group: row.group_label, time: row.time_label };
}

/** Rows from Teams and Slack point at the thread's first message, or at the conversation itself. */
function readThreadParentId(row: InboxRowSql): string | undefined {
  if (!row.id.startsWith("chat-inbox:") || row.thread_id === row.channel_id) return undefined;
  return row.thread_id;
}

function readMoments(row: InboxRowSql) {
  return {
    arrivedAt: row.arrived_at,
    answeredArrivedAt: row.answered_arrived_at ?? undefined,
    reactedMessageAt: row.reacted_message_at ?? undefined,
  };
}

function trueOrAbsent(flag: number): true | undefined {
  return flag === 1 ? true : undefined;
}

/** A draft for a chat with one person shows who it goes to, and so does a chat they never wrote in. */
function findRowPicture(row: InboxRowSql, findPicture: FindPictureUrl): string | undefined {
  const isFromNobody = row.kind === "agent" || row.sender_subject_id === "";
  const picture =
    isFromNobody && row.peer_value !== null
      ? findPicture(row.account_id, row.peer_value)
      : undefined;
  return picture ?? findSenderAvatarUrl(findPicture, row);
}

/** Who a row shows: the other one of two, or whoever wrote last in a chat with more people. */
function describeSender(row: InboxRowSql, findPicture: FindPictureUrl) {
  const isDirect = row.is_direct === 1;
  if (row.answered_arrived_at !== null && !isDirect) {
    return {
      sender: row.sender,
      initials: "YO",
      tint: "e" as const,
      avatarUrl: findPicture(row.account_id, SELF_PERSON),
    };
  }
  return {
    sender: isDirect ? row.title : row.sender,
    initials: row.initials ?? undefined,
    tint: (row.tint ?? undefined) as AvatarTint | undefined,
    avatarUrl: findRowPicture(row, findPicture),
  };
}

/** Shows a stored row of the inbox as the window gets it. */
export function mapInboxRow(
  row: InboxRowSql,
  liveNowMs: number | undefined,
  findPicture: FindPictureUrl,
): InboxItemView {
  const shown = describeInboxTime(row, liveNowMs);
  return {
    id: row.id,
    kind: row.kind as InboxItemKind,
    source: row.source as SourceKind,
    accountId: row.account_id,
    account: row.account_label,
    group: shown.group,
    senderEmail: row.sender_email ?? undefined,
    title: row.title,
    snippet: row.snippet,
    time: shown.time,
    ...readMoments(row),
    eventStartAt: row.event_start_at ?? undefined,
    ...describeSender(row, findPicture),
    presence: readPersonPresenceForRow(row),
    channelId: row.channel_id ?? undefined,
    threadParentId: readThreadParentId(row),
    calendarDay: row.calendar_day ?? undefined,
    calendarDayNum: row.calendar_day_num ?? undefined,
    draftRef: row.draft_ref ?? undefined,
    agentClient: row.agent_client ?? undefined,
    isVoice: trueOrAbsent(row.is_voice),
    unread: row.unread === 1,
    flagged: row.flagged === 1,
    cue: row.overlap_cue ?? undefined,
    triageState: row.state,
    rev: row.rev,
  };
}

const MAX_LISTED_ITEMS = 2_000;
const MIN_LISTED_PER_ACCOUNT = 200;
const NO_LIMIT = -1;

const NOT_A_HIDDEN_CHAT_SQL = `((i.channel_id IS NULL AND i.kind != 'channel') OR i.kind = 'agent' OR EXISTS (
  SELECT 1 FROM containers c
  WHERE c.id = i.channel_id AND c.account_id = i.account_id AND c.is_included = 1))`;

const IS_WANTED_CHANNEL_SQL = `EXISTS (
  SELECT 1 FROM containers c WHERE c.id = i.channel_id AND c.kind = 'channel'
    AND ${IS_MORE_THAN_MENTIONS_WANTED_SQL}
)`;

/** SQL that is true for a chat that the person put in the inbox or snoozed since its last message. */
const IS_KEPT_BY_PERSON_SQL = `(i.state = 'snoozed' OR EXISTS (SELECT 1 FROM local_triage_intent kept
  WHERE kept.inbox_id = i.id AND kept.woke_at >= i.arrived_at))`;

const NOT_SWITCHED_OFF_SQL = `(IFNULL(i.channel_id, '') NOT IN (${SWITCHED_OFF_CHATS_SQL})
  AND NOT EXISTS (
    SELECT 1 FROM containers c
    WHERE c.id = i.channel_id AND c.account_id = i.account_id AND c.is_included = 0
  )
  AND (i.kind != 'channel' OR i.source NOT IN (${QUIET_CHAT_SOURCES_SQL}) OR ${IS_WANTED_CHANNEL_SQL}
    OR ${IS_KEPT_BY_PERSON_SQL}))`;

/** A draft is there once, so it stays when the chat it answers is left out. */
const NOT_A_REPEATED_CHAT_SQL = `(i.kind = 'agent'
  OR IFNULL(i.channel_id, '') NOT IN (${REPEATED_CHATS_SQL}))`;

/** SQL that is true for a row `i` that the inbox shows when it is open. */
export const IS_IN_INBOX_SQL = `${NOT_A_HIDDEN_CHAT_SQL} AND ${NOT_A_REPEATED_CHAT_SQL}
  AND ${NOT_SWITCHED_OFF_SQL}`;

interface InboxListOptions {
  /** The only state to list, instead of what is open. */
  readonly state?: InboxTriageState | undefined;
  readonly isFlagged?: boolean;
  readonly includeSettled?: boolean;
  readonly arrivedAfterMs?: number | undefined;
  readonly accountIds?: ReadonlyArray<string>;
  readonly skipHiddenChats?: boolean;
  readonly skipRepeatedChats?: boolean;
  /** Has a chat show what the person wrote in it last, when that is newer than its message. */
  readonly followsOwnAnswers?: boolean;
  readonly liveNowMs?: number | undefined;
  readonly limit?: number | undefined;
}

/** The state to search by. With ids, the `+` has SQLite look those up instead of a whole state. */
function readStateColumn(ids: ReadonlyArray<string> | undefined): string {
  return ids === undefined ? "i.state" : "+i.state";
}

/** Builds the query for the listed rows, each with the time it came. */
function buildListedRowsSql(
  options: InboxListOptions,
  ids: ReadonlyArray<string> | undefined,
): string {
  const whereParts: Array<string> = [NOT_SWITCHED_OFF_SQL];
  const { state = options.includeSettled === true ? undefined : "open" } = options;
  if (state !== undefined) whereParts.push(`${readStateColumn(ids)} = '${state}'`);
  if (options.isFlagged === true) whereParts.push("i.flagged = 1");
  if (options.arrivedAfterMs !== undefined) {
    whereParts.push(`i.arrived_at > ${String(options.arrivedAfterMs)}`);
  }
  if (options.accountIds !== undefined) {
    whereParts.push(`i.account_id IN (${options.accountIds.map(() => "?").join(", ")})`);
  }
  if (options.skipHiddenChats === true) whereParts.push(NOT_A_HIDDEN_CHAT_SQL);
  if (options.skipRepeatedChats === true) whereParts.push(NOT_A_REPEATED_CHAT_SQL);
  return `SELECT *, ${CAME_AT_SQL} AS came_at
    FROM (${options.followsOwnAnswers === true ? SHOWN_SELECT : STORED_SELECT} WHERE ${whereParts.join(" AND ")}
      ${filterByIds("i.id", ids).sql})`;
}

/** A row of the inbox with what decides its place and whether it is listed. */
export interface PlacedInboxItem {
  readonly id: string;
  readonly accountId: string;
  /** What it is about now, which for a chat is its newest message that counts. */
  readonly targetId: string;
  readonly cameAt: number;
  readonly item: InboxItemView;
}

/** Reads all rows of the inbox newest first, or only those with certain ids. */
export function readInboxRows(
  db: DatabaseSync,
  options: InboxListOptions,
  ids?: ReadonlyArray<string>,
): Array<PlacedInboxItem> {
  const rows = sqlAll<ListedRowSql>(
    db,
    `${buildListedRowsSql(options, ids)} ORDER BY came_at DESC, arrived_at DESC LIMIT ?`,
    ...(options.accountIds ?? []),
    ...filterByIds("i.id", ids).params,
    options.limit ?? NO_LIMIT,
  );
  const findPicture = findPicturesFor(db, ids);
  return rows.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    targetId: row.target_id,
    cameAt: row.came_at,
    item: mapInboxRow(row, options.liveNowMs, findPicture),
  }));
}

/** Lists the newest items, with the newest of every account however old those are. */
export function listNewestItems(rows: ReadonlyArray<PlacedInboxItem>): Array<InboxItemView> {
  const seen = new Map<string, number>();
  const listed = rows.filter(({ accountId }, index) => {
    const placeInAccount = seen.get(accountId) ?? 0;
    seen.set(accountId, placeInAccount + 1);
    return index < MAX_LISTED_ITEMS || placeInAccount < MIN_LISTED_PER_ACCOUNT;
  });
  return listed.map(({ item }) => item);
}

/**
 * Reads Unified Inbox items newest first, counting a woken item as new when it came back. Without a
 * limit of its own, a full list still has the newest items of every account.
 */
export function queryInboxItems(db: DatabaseSync, options: InboxListOptions): Array<InboxItemView> {
  const rows = readInboxRows(db, options);
  return options.limit === undefined ? listNewestItems(rows) : rows.map(({ item }) => item);
}

/**
 * Reads the snoozed items in the order they come back, or those in other states newest first. Each
 * state is read on its own, because the index has the newest of a state first.
 */
export function queryInboxItemsByStates(
  db: DatabaseSync,
  options: {
    readonly states: ReadonlyArray<string>;
    readonly accountId?: string | undefined;
    readonly liveNowMs?: number | undefined;
    readonly limit?: number | undefined;
  },
): Array<InboxItemView> {
  const { states, accountId, limit = MAX_LISTED_ITEMS } = options;
  const isSnoozed = states.includes("snoozed");
  const rows = states.flatMap((state) =>
    sqlAll<InboxRowSql>(
      db,
      `${SHOWN_SELECT}
       JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
       WHERE i.state = ? AND i.account_id = ifnull(?, i.account_id)
         AND ${IS_IN_INBOX_SQL}
       ORDER BY ${isSnoozed ? "t.snoozed_until ASC," : ""} i.arrived_at DESC
       LIMIT ?`,
      state,
      accountId ?? null,
      limit,
    ),
  );
  if (!isSnoozed) rows.sort((a, b) => b.arrived_at - a.arrived_at);
  const findPicture = readPictureUrls(db);
  return rows.slice(0, limit).map((row) => mapInboxRow(row, options.liveNowMs, findPicture));
}

/** Reads the ids of all items of enabled accounts in some triage states, however many are listed. */
export function readInboxIds(
  db: DatabaseSync,
  states: ReadonlyArray<string>,
  {
    ids,
    onlyUnread = false,
  }: { readonly ids?: ReadonlyArray<string> | undefined; readonly onlyUnread?: boolean } = {},
): Array<{ readonly id: string }> {
  const filter = filterByIds("i.id", ids);
  return sqlAll<{ readonly id: string }>(
    db,
    `SELECT i.id
     FROM inbox_items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE ${readStateColumn(ids)} IN (${states.map(() => "?").join(", ")})
       ${onlyUnread ? "AND i.unread = 1" : ""}
       AND ${IS_IN_INBOX_SQL} ${filter.sql}`,
    ...states,
    ...filter.params,
  );
}

/** Counts what is unread in the inbox, for the Dock icon. */
export function queryUnreadInboxCount(db: DatabaseSync): number {
  return readInboxIds(db, ["open"], { onlyUnread: true }).length;
}

/**
 * Reads one inbox item in any triage state by its own id or the id of a message in it, as long as
 * its account is turned on.
 */
export function queryInboxItemById(
  db: DatabaseSync,
  options: { readonly id: string; readonly liveNowMs: number | undefined },
): InboxItemView | undefined {
  const row = sqlGet<InboxRowSql>(
    db,
    `${SHOWN_SELECT}
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE (i.id = ? OR i.thread_id = (SELECT thread_id FROM items WHERE id = ?))
       AND i.state != 'held' AND ${NOT_A_HIDDEN_CHAT_SQL} AND ${NOT_SWITCHED_OFF_SQL}`,
    options.id,
    options.id,
  );
  if (row === undefined) return undefined;
  return mapInboxRow(row, options.liveNowMs, (...person) => readPersonPictureUrl(db, ...person));
}
