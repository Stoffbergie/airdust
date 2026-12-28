import type { DatabaseSync } from "node:sqlite";

import type {
  CalendarTone,
  GlobalSearchResponse,
  SearchHitView,
  SourceKind,
} from "@airdust/contracts";
import { readTeamName } from "@airdust/shared/chatPlace";
import { isChatSource } from "@airdust/shared/chatSources";

import { dropOccurrenceMark } from "../adapters/calendar/inviteInbox.ts";
import {
  shownFolderIdOfStored,
  shownMessageId,
  type StoredMailIdentity,
} from "../adapters/mail/mailIdentity.ts";
import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { CHAT_SOURCES_SQL } from "./chatSourcesSql.ts";
import { toPlainDescription } from "./eventDescription.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { mergeFoundCopies } from "./repeatedChats.ts";
import type { SearchContext } from "./SearchEngine.ts";
import { formatEventStart, scoreSearchHit } from "./searchScoring.ts";
import { foldText, matchesEveryTerm } from "./searchText.ts";

const MAX_ENTITY_HITS = 6;
const MAX_CHANNEL_HITS = 20;
const WORDS_BEFORE_MATCH = 5;

interface EventText {
  readonly title: string;
  readonly description: string;
  readonly organizer_name: string;
  readonly location_name: string | null;
}

interface CalendarSearchRow extends EventText {
  readonly id: string;
  readonly account_id: string;
  readonly calendar_id: string;
  readonly ical_uid: string;
  readonly day_of_month: number;
  readonly duration_minutes: number;
  readonly is_all_day: number;
  readonly is_cancelled: number;
  readonly start_at: number;
  readonly end_at: number;
}

function sqlPlaceholders(values: ReadonlyArray<string>): string {
  return values.map(() => "?").join(", ");
}

/**
 * SQL that leaves out deleted mail, and chats that are switched off or were left, before a limit
 * applies. The `+` makes SQLite look up the thread, instead of reading all deleted mail each time.
 */
export function buildVisibleItemCondition(table: "i" | "a"): string {
  return `(${table}.source NOT IN (${CHAT_SOURCES_SQL})
    OR EXISTS (
      SELECT 1 FROM containers shown WHERE shown.id = ${table}.container_id AND shown.is_included = 1))
    AND NOT (${table}.source = 'mail' AND EXISTS (
      SELECT 1 FROM inbox_items gone
      WHERE gone.thread_id = ${table}.thread_id AND +gone.state = 'deleted' AND gone.kind = 'mail'))`;
}

function matchesEvent(row: EventText, foldedTerms: ReadonlyArray<string>): boolean {
  const text = [row.title, row.organizer_name, row.location_name ?? "", row.description].join("\n");
  return matchesEveryTerm(foldText(text), foldedTerms);
}

type EventMoment = Pick<CalendarSearchRow, "start_at" | "end_at" | "is_cancelled">;

/** Orders events that are not over first, each group nearest to now first. */
export function compareToNow(a: EventMoment, b: EventMoment, nowMs: number): number {
  const isOverA = a.end_at < nowMs;
  const isOverB = b.end_at < nowMs;
  if (isOverA !== isOverB) return isOverA ? 1 : -1;
  return Math.abs(a.start_at - nowMs) - Math.abs(b.start_at - nowMs);
}

/**
 * Orders the dates of a series. Among those to come, and among those past, one that is on goes
 * first.
 */
export function compareOccurrences(a: EventMoment, b: EventMoment, nowMs: number): number {
  const isSameSideOfNow = a.end_at < nowMs === b.end_at < nowMs;
  if (isSameSideOfNow && a.is_cancelled !== b.is_cancelled) return a.is_cancelled - b.is_cancelled;
  return compareToNow(a, b, nowMs);
}

/** Shows where an event takes place, or the part of its description that only the search found. */
function describeEventMatch(row: CalendarSearchRow, foldedTerms: ReadonlyArray<string>): string {
  const location = row.location_name ?? "";
  const visibleText = foldText([row.title, row.organizer_name, location].join("\n"));
  const hiddenTerms = foldedTerms.filter((term) => !matchesEveryTerm(visibleText, [term]));
  if (hiddenTerms.length === 0) return location.length > 0 ? location : row.description;
  const words = row.description.split(/\s+/);
  const matchIndex = words.findIndex((_, index) =>
    hiddenTerms.some((term) => {
      const wordsToCompare = words.slice(index, index + term.split(" ").length);
      return matchesEveryTerm(foldText(wordsToCompare.join(" ")), [term]);
    }),
  );
  const start = Math.max(0, matchIndex - WORDS_BEFORE_MATCH);
  return start === 0 ? row.description : `…${words.slice(start).join(" ")}`;
}

function toEventHit(ctx: SearchContext, row: CalendarSearchRow, score: number): SearchHitView {
  const isAllDay = row.is_all_day === 1;
  const state = row.is_cancelled === 1 ? "Cancelled" : "";
  const duration = isAllDay ? "All day" : `${String(row.duration_minutes)} min`;
  return {
    id: row.id,
    kind: "calendar",
    source: "calendar",
    accountId: row.account_id,
    title: row.title,
    subtitle: [row.organizer_name, duration, state].filter((part) => part.length > 0).join(" · "),
    snippet: describeEventMatch(row, ctx.foldedTerms),
    time: formatEventStart(row.start_at, isAllDay, ctx.nowMs),
    calendarDayNum: row.day_of_month,
    targetSection: "calendar",
    targetId: row.id,
    score,
  };
}

/** Finds matching events. The occurrences of a series share their text, so each text is read once. */
function findMatchingEvents(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
): Array<CalendarSearchRow> {
  const { cals } = querySourceConfigs(ctx.db).calendar;
  const isSample =
    sqlGet<{ readonly n: number }>(
      ctx.db,
      `SELECT 1 AS n FROM accounts WHERE id IN ('calendar:work', 'calendar:personal') LIMIT 1`,
    ) !== undefined;
  const extraTeams =
    isSample && cals.teams && !ctx.isConnectionSearch
      ? sqlAll<{ readonly id: string }>(
          ctx.db,
          `SELECT id FROM accounts WHERE source = 'teams'`,
        ).map((row) => row.id)
      : [];
  const searchIds = [...new Set([...accountIds, ...extraTeams])];
  if (searchIds.length === 0) return [];
  const texts = sqlAll<EventText & { readonly rowids: string }>(
    ctx.db,
    `SELECT title, organizer_name, location_name, description, json_group_array(rowid) AS rowids
     FROM calendar_events WHERE account_id IN (${sqlPlaceholders(searchIds)})
     GROUP BY title, organizer_name, location_name, description`,
    ...searchIds,
  );
  const textByRowid = new Map<number, EventText>();
  for (const { rowids, ...stored } of texts) {
    const text = { ...stored, description: toPlainDescription(stored.description) };
    if (!matchesEvent(text, ctx.foldedTerms)) continue;
    for (const rowid of parseJsonSafe<Array<number>>(rowids, [])) textByRowid.set(rowid, text);
  }
  const isFixture = ctx.isFixtureMode === true || isSample;
  const rows = sqlAll<Omit<CalendarSearchRow, keyof EventText> & { readonly rowid: number }>(
    ctx.db,
    `SELECT rowid, id, account_id, calendar_id, ical_uid, day_of_month, duration_minutes, is_all_day, is_cancelled, start_at, end_at
     FROM calendar_events WHERE rowid IN (SELECT value FROM json_each(?))
     ORDER BY account_id, calendar_id, provider_event_id, occurrence_key`,
    JSON.stringify([...textByRowid.keys()]),
  );
  return rows.flatMap(({ rowid, ...row }) => {
    const text = textByRowid.get(rowid);
    const hidden =
      isFixture && Object.hasOwn(cals, row.calendar_id) && !cals[row.calendar_id as CalendarTone];
    return text === undefined || hidden ? [] : [{ ...row, ...text }];
  });
}

/**
 * Searches calendar events: the next ones first, then the latest past ones. A repeating event shows
 * once, at its next occurrence. An event scores at least as high as every event listed after it.
 */
export function searchCalendarMatches(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
): Array<SearchHitView> {
  if (querySourceConfigs(ctx.db).calendar.isOff === true) return [];
  const bySeries = new Map<string, CalendarSearchRow>();
  for (const row of findMatchingEvents(ctx, accountIds)) {
    const seriesKey = `${row.account_id}|${dropOccurrenceMark(row.ical_uid)}|${row.title}`;
    const current = bySeries.get(seriesKey);
    if (current === undefined || compareOccurrences(row, current, ctx.nowMs) < 0) {
      bySeries.set(seriesKey, row);
    }
  }
  const nextFirst = [...bySeries.values()]
    .sort((a, b) => compareToNow(a, b, ctx.nowMs))
    .slice(0, MAX_ENTITY_HITS);
  const hits: Array<SearchHitView> = [];
  let highestLaterScore = 0;
  for (const row of nextFirst.toReversed()) {
    const ownScore = scoreSearchHit({
      rankIndex: 0,
      createdAt: row.start_at,
      nowMs: ctx.nowMs,
      foldedTerms: ctx.foldedTerms,
      title: row.title,
      sender: row.organizer_name,
    });
    const score = Math.max(ownScore, highestLaterScore);
    hits.unshift(toEventHit(ctx, row, score));
    highestLaterScore = score;
  }
  return hits;
}

/** Searches included chat channels: matches in the name first, then the topic, then the team. */
export function searchChannels(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
): GlobalSearchResponse["channels"] {
  const channels = sqlAll<GlobalSearchResponse["channels"][number]>(
    ctx.db,
    `SELECT id, source, name, topic, workspace_name AS workspaceName FROM containers
     WHERE account_id IN (${sqlPlaceholders(accountIds)}) AND kind = 'channel' AND is_included = 1
     ORDER BY name, workspace_name`,
    ...accountIds,
  );
  const matches = (text: string) => matchesEveryTerm(foldText(text), ctx.foldedTerms);
  const named = channels.filter((row) => matches(row.name));
  const byTopic = channels.filter((row) => matches(`${row.name}\n${row.topic}`));
  const byTeam = channels.filter((row) =>
    matches(`${row.name}\n${row.topic}\n${row.workspaceName}`),
  );
  const found = [...new Set([...named, ...byTopic, ...byTeam])];
  return mergeFoundCopies(found, ctx.repeatedChats, (row) => row.id).slice(0, MAX_CHANNEL_HITS);
}

/** Team names that more than one organisation has, so they only tell a team apart with both. */
export function readSharedTeamNames(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): ReadonlySet<string> {
  const names = sqlAll<{ readonly workspaceName: string }>(
    db,
    `SELECT DISTINCT workspace_name AS workspaceName FROM containers
     WHERE account_id IN (${sqlPlaceholders(accountIds)}) AND source = 'teams'
       AND kind = 'channel' AND is_included = 1`,
    ...accountIds,
  ).map((row) => readTeamName("teams", row.workspaceName));
  return new Set(names.filter((name, index) => names.indexOf(name) !== index));
}

function findAttachmentIds(ctx: SearchContext, accountIds: ReadonlyArray<string>): Array<string> {
  const files = sqlAll<{
    readonly id: string;
    readonly filename: string;
    readonly container_id: string | null;
  }>(
    ctx.db,
    `SELECT a.id, a.filename, a.container_id FROM attachments a
     WHERE a.account_id IN (${sqlPlaceholders(accountIds)}) AND NOT (a.is_inline = 1 AND a.mime_type LIKE 'image/%')
       AND ${buildVisibleItemCondition("a")}
     ORDER BY a.created_at DESC`,
    ...accountIds,
  ).filter((row) => {
    const filename = foldText(row.filename);
    return ctx.foldedTerms.every((term) => filename.includes(term));
  });
  return mergeFoundCopies(files, ctx.repeatedChats, (row) => row.container_id)
    .slice(0, MAX_ENTITY_HITS)
    .map((row) => row.id);
}

/**
 * The id of a found item. A connection comes back with it later, when a rebuilt index may have
 * given the number of a mail to another one, so for a connection it also says which mail it is.
 */
export function nameFoundItem(
  { isConnectionSearch }: Pick<SearchContext, "isConnectionSearch">,
  row: StoredMailIdentity & { readonly id: string; readonly source: string },
): string {
  return isConnectionSearch && row.source === "mail" ? shownMessageId(row) : row.id;
}

/** Mail opens at the message itself, straight from its Apple Mail folder without an inbox row. */
export function resolveSearchTargetId(
  row: StoredMailIdentity & {
    readonly source: string;
    readonly item_id: string;
    readonly inbox_id: string | null;
  },
): string {
  if (isChatSource(row.source)) return row.item_id;
  if (row.source !== "mail") return row.inbox_id ?? row.item_id;
  if (row.inbox_id === null) return shownFolderIdOfStored(row);
  return shownMessageId({ ...row, id: row.item_id });
}

/** Searches attachment file names, newest first, leaving out images embedded in a message. */
export function searchAttachments(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
): GlobalSearchResponse["attachments"] {
  const ids = findAttachmentIds(ctx, accountIds);
  return sqlAll<
    StoredMailIdentity & {
      readonly id: string;
      readonly filename: string;
      readonly mime_type: string;
      readonly size_bytes: number;
      readonly source: string;
      readonly sender_name: string;
      readonly item_id: string;
      readonly container_id: string | null;
      readonly inbox_id: string | null;
      readonly parent_item_id: string | null;
    }
  >(
    ctx.db,
    `SELECT a.id, a.filename, a.mime_type, a.size_bytes, a.source, a.item_id, a.container_id,
            i.external_id, i.account_id, i.global_key, i.sender_email, i.created_at,
            i.parent_item_id, i.sender_name,
            (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = a.thread_id LIMIT 1) AS inbox_id
     FROM attachments a JOIN items i ON i.id = a.item_id WHERE a.id IN (${sqlPlaceholders(ids)}) ORDER BY a.created_at DESC`,
    ...ids,
  ).map((row) => {
    const isChat = isChatSource(row.source);
    return {
      id: row.id,
      source: row.source as SourceKind,
      accountId: row.account_id,
      name: row.filename,
      author: row.sender_name,
      sizeLabel: formatBytesLabel(row.size_bytes),
      mimeType: row.mime_type,
      targetSection: isChat ? "chats" : "inbox",
      targetId: resolveSearchTargetId(row),
      itemId: nameFoundItem(ctx, { ...row, id: row.item_id }),
      channelId: row.container_id ?? undefined,
      threadParentId: row.parent_item_id ?? undefined,
    };
  });
}
