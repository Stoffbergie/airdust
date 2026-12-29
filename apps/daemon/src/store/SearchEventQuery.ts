import type { CalendarTone, SearchHitView } from "@airdust/contracts";

import { dropOccurrenceMark } from "../adapters/calendar/inviteInbox.ts";
import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { toPlainDescription } from "./eventDescription.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { buildRangeCondition } from "./searchConditions.ts";
import type { SearchContext } from "./SearchEngine.ts";
import { startNearMatch } from "./searchExcerpt.ts";
import { limitFound } from "./SearchItemQuery.ts";
import { formatEventStart, scoreSearchHit } from "./searchScoring.ts";
import { foldText, matchesEveryTerm } from "./searchText.ts";

const MAX_EVENT_HITS = 6;

interface EventText {
  readonly title: string;
  readonly description: string;
  readonly organizer_name: string;
  readonly organizer_email: string;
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

/** `đ` is a letter of its own and not a `d` with an accent, but many people type it as one. */
function withoutBarredD(foldedText: string): string {
  return foldedText.replaceAll("đ", "d");
}

function matchesEvent(row: EventText, foldedTerms: ReadonlyArray<string>): boolean {
  const text = [row.title, row.organizer_name, row.location_name ?? "", row.description].join("\n");
  return matchesEveryTerm(withoutBarredD(foldText(text)), foldedTerms.map(withoutBarredD));
}

function isOrganizedBy({ narrowing }: SearchContext, row: EventText): boolean {
  if (narrowing?.mine !== undefined) return narrowing.mine.has(row.organizer_email.toLowerCase());
  if (narrowing?.address !== undefined) {
    return row.organizer_email.toLowerCase() === narrowing.address;
  }
  const names = narrowing?.sender ?? [];
  const organizer = foldText(`${row.organizer_name}\n${row.organizer_email}`);
  return (
    names.length === 0 || names.some(({ text }) => matchesEveryTerm(organizer, [foldText(text)]))
  );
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
  return startNearMatch(row.description, hiddenTerms);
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
    atMs: ctx.isConnectionSearch ? row.start_at : undefined,
    calendarDayNum: row.day_of_month,
    targetSection: "calendar",
    targetId: row.id,
    score,
  };
}

/** SQL that is true for an event some people organize or were asked to, with its parameters. */
function buildGuestCondition({ narrowing }: SearchContext): {
  readonly sql: string;
  readonly params: ReadonlyArray<string>;
} {
  if (narrowing?.people === undefined) return { sql: "TRUE", params: [] };
  const { name, addresses } = narrowing.people;
  const isThem = (email: string, guestName: string) =>
    `(lower(${email}) IN (SELECT value FROM json_each(?)) OR (coalesce(${email}, '') = ''
      AND ? != '' AND instr(' ' || lower(${guestName}), ' ' || ?) > 0))`;
  const them = [JSON.stringify(addresses), name.toLowerCase(), name.toLowerCase()];
  return {
    sql: `(${isThem("organizer_email", "organizer_name")} OR EXISTS (
      SELECT 1 FROM json_each(attendees_json) guest
      WHERE ${isThem("guest.value ->> 'email'", "guest.value ->> 'name'")}))`,
    params: [...them, ...them],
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
    `SELECT title, organizer_name, organizer_email, location_name, description, json_group_array(rowid) AS rowids
     FROM calendar_events WHERE account_id IN (${searchIds.map(() => "?").join(", ")})
     GROUP BY title, organizer_name, organizer_email, location_name, description`,
    ...searchIds,
  );
  const textByRowid = new Map<number, EventText>();
  for (const { rowids, ...stored } of texts) {
    const text = { ...stored, description: toPlainDescription(stored.description) };
    if (!matchesEvent(text, ctx.foldedTerms) || !isOrganizedBy(ctx, text)) continue;
    for (const rowid of parseJsonSafe<Array<number>>(rowids, [])) textByRowid.set(rowid, text);
  }
  const isFixture = ctx.isFixtureMode === true || isSample;
  const withGuest = buildGuestCondition(ctx);
  const rows = sqlAll<Omit<CalendarSearchRow, keyof EventText> & { readonly rowid: number }>(
    ctx.db,
    `SELECT rowid, id, account_id, calendar_id, ical_uid, day_of_month, duration_minutes, is_all_day, is_cancelled, start_at, end_at
     FROM calendar_events WHERE rowid IN (SELECT value FROM json_each(?))
       AND ${buildRangeCondition("start_at", ctx.narrowing?.ranges)} AND ${withGuest.sql}
     ORDER BY account_id, calendar_id, provider_event_id, occurrence_key`,
    JSON.stringify([...textByRowid.keys()]),
    ...withGuest.params,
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
    .slice(0, limitFound(ctx, MAX_EVENT_HITS));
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
