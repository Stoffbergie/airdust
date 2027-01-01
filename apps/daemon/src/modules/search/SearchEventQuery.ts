import type { DatabaseSync } from "node:sqlite";

import type { CalendarTone, SearchHitView } from "@airdust/contracts";

import { readKept } from "../../store/keptReads.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../../store/queryRows.ts";
import { querySourceConfigs } from "../agents/store/drafts/AgentDraftQueries.ts";
import { dropOccurrenceMark } from "../calendar/store/changedOccurrence.ts";
import { toPlainDescription } from "../calendar/store/eventDescription.ts";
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

/** The text that some events of an account share, ready to compare. */
interface PreparedEventText {
  readonly accountId: string;
  readonly rowids: ReadonlyArray<number>;
  readonly searched: string;
  readonly organizer: string;
  readonly organizerEmail: string;
}

/** Reads the text of all events. The occurrences of a series share theirs, so it is read once. */
function readEventTexts(db: DatabaseSync): ReadonlyArray<PreparedEventText> {
  return sqlAll<EventText & { readonly account_id: string; readonly rowids: string }>(
    db,
    `SELECT account_id, title, organizer_name, organizer_email, location_name, description,
       json_group_array(rowid) AS rowids
     FROM calendar_events
     GROUP BY account_id, title, organizer_name, organizer_email, location_name, description`,
  ).map((row) => {
    const description = toPlainDescription(row.description);
    const text = [row.title, row.organizer_name, row.location_name ?? "", description].join("\n");
    return {
      accountId: row.account_id,
      rowids: parseJsonSafe<Array<number>>(row.rowids, []),
      searched: withoutBarredD(foldText(text)),
      organizer: foldText(`${row.organizer_name}\n${row.organizer_email}`),
      organizerEmail: row.organizer_email.toLowerCase(),
    };
  });
}

function isOrganizedBy({ narrowing }: SearchContext, event: PreparedEventText): boolean {
  if (narrowing?.mine !== undefined) return narrowing.mine.has(event.organizerEmail);
  if (narrowing?.address !== undefined) return event.organizerEmail === narrowing.address;
  const names = narrowing?.sender ?? [];
  return (
    names.length === 0 ||
    names.some(({ text }) => matchesEveryTerm(event.organizer, [foldText(text)]))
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
  if (hiddenTerms.length === 0 && location.length > 0) return location;
  const description = toPlainDescription(row.description);
  return hiddenTerms.length === 0 ? description : startNearMatch(description, hiddenTerms);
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
  const { names, addresses } = narrowing.people;
  const isThem = (email: string, guestName: string) =>
    `(lower(${email}) IN (SELECT value FROM json_each(?)) OR (coalesce(${email}, '') = ''
      AND lower(${guestName}) IN (SELECT value FROM json_each(?))))`;
  const them = [JSON.stringify(addresses), JSON.stringify(names)];
  return {
    sql: `(${isThem("organizer_email", "organizer_name")} OR EXISTS (
      SELECT 1 FROM json_each(attendees_json) guest
      WHERE ${isThem("guest.value ->> 'email'", "guest.value ->> 'name'")}))`,
    params: [...them, ...them],
  };
}

/** Finds matching events. */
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
  const terms = ctx.foldedTerms.map(withoutBarredD);
  const rowids = readKept(ctx.db, "eventTexts", () => readEventTexts(ctx.db))
    .filter(
      (event) =>
        searchIds.includes(event.accountId) &&
        matchesEveryTerm(event.searched, terms) &&
        isOrganizedBy(ctx, event),
    )
    .flatMap((event) => event.rowids);
  const isFixture = ctx.isFixtureMode === true || isSample;
  const withGuest = buildGuestCondition(ctx);
  return sqlAll<CalendarSearchRow>(
    ctx.db,
    `SELECT id, title, organizer_name, organizer_email, location_name, description, account_id, calendar_id, ical_uid, day_of_month, duration_minutes, is_all_day, is_cancelled, start_at, end_at
     FROM calendar_events WHERE rowid IN (SELECT value FROM json_each(?))
       AND ${buildRangeCondition("start_at", ctx.narrowing?.ranges)} AND ${withGuest.sql}
     ORDER BY account_id, calendar_id, provider_event_id, occurrence_key`,
    JSON.stringify(rowids),
    ...withGuest.params,
  ).filter(
    ({ calendar_id: id }) => !isFixture || !Object.hasOwn(cals, id) || cals[id as CalendarTone],
  );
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
