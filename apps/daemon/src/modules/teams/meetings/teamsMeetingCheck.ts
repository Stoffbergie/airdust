// @effect-diagnostics globalDate:off
import * as Schema from "effect/Schema";

import { asRecord, asString } from "../../../formats/jsonValue.ts";
import { DAY_MS, parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { adoptCalendarIds } from "../../calendar/store/arrivedMeetings.ts";
import { moveAttachedItems } from "../../calendar/store/CalendarAttachedItems.ts";
import { deleteLocalCalendarEvent } from "../../calendar/store/CalendarMutations.ts";
import {
  AnswerPayload,
  CancelPayload,
  type ChangePayload,
  CreatePayload,
  isChange,
  type MadeMeeting,
} from "../../calendar/store/meetingPayload.ts";
import { isOtherCall, readCallKey } from "../../links/callKey.ts";
import { parseTeamsAccountId } from "../signIn/tokenCrypto.ts";
import { isTeamsSessionUnlocked } from "../signIn/tokenStore.ts";
import {
  ensureTeamsSession,
  requestTeams,
  type TeamsApiDeps,
  type TeamsAuthSession,
} from "../teamsApi.ts";
import {
  describeMade,
  findTeamsEvent,
  isSameStart,
  listTeamsEvents,
  parseTeamsEvent,
  type TeamsCalendarEvent,
  toMidnight,
} from "./teamsCalendar.ts";

/** Teams can take a moment to show what it took, so a missing one is only believed after this. */
const SETTLE_AFTER_MS = 60_000;
const STOP_LOOKING_AFTER_MS = 2 * DAY_MS;
const FIRST_GAP_MS = 10_000;
const LONGEST_GAP_MS = 60 * 60_000;

const isAnswer = Schema.is(AnswerPayload);
const isCancel = Schema.is(CancelPayload);
const isCreate = Schema.is(CreatePayload);
const TEAMS_ANSWERS = { accepted: "Accepted", maybe: "Tentative", declined: "Declined" } as const;

interface UncertainRow {
  readonly id: string;
  readonly account_id: string;
  readonly payload_json: string;
  readonly updated_at: number;
}

/** What the calendar says became of a send. Without one it cannot tell. */
interface Arrival {
  readonly hasArrived: boolean;
  readonly made?: MadeMeeting | undefined;
}

/** Teams keeps no milliseconds. */
const isSameSecond = (a: number, b: number) => Math.trunc(a / 1000) === Math.trunc(b / 1000);
const isSameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function isSameEnd(event: TeamsCalendarEvent, meeting: CreatePayload["meeting"]): boolean {
  if (meeting.isAllDay) {
    const end = meeting.endAt % 60_000 === 59_000 ? meeting.endAt + 1000 : meeting.endAt;
    return event.raw["isAllDayEvent"] === true && toMidnight(event.endAt) === end;
  }
  return event.raw["isAllDayEvent"] !== true && Math.abs(event.endAt - meeting.endAt) < 60_000;
}

function matchesAttendees(
  event: TeamsCalendarEvent,
  people: CreatePayload["meeting"]["people"],
): boolean | undefined {
  if (!Array.isArray(event.raw["attendees"])) return undefined;
  const actual = new Set(
    event.raw["attendees"]
      .map(asRecord)
      .filter((row) => asString(row["type"]).toLowerCase() !== "organizer")
      .map((row) => asString(row["address"]).toLowerCase())
      .filter(Boolean),
  );
  const expected = new Set(people.map(({ email }) => email.toLowerCase()));
  return actual.size === expected.size && [...expected].every((email) => actual.has(email));
}

async function verifyDetailAttendees(
  session: TeamsAuthSession,
  event: TeamsCalendarEvent,
  people: CreatePayload["meeting"]["people"],
  deps?: TeamsApiDeps,
): Promise<boolean> {
  if (people.length === 0 || matchesAttendees(event, people) !== undefined) return true;
  try {
    const url = `${session.middleTier}/v2.0/me/calendars/events/${encodeURIComponent(event.objectId)}`;
    const response = await requestTeams(
      session,
      { operation: "meeting", url, signIn: "people" },
      deps,
    );
    const raw = asRecord(await response.json());
    const detail = parseTeamsEvent(raw["value"] ?? raw);
    return matchesAttendees(detail, people) === true;
  } catch {
    return false;
  }
}

/**
 * Another call makes it another meeting. One that only has the same name around that time could be
 * it, and so could each of two that fit, so then the calendar cannot tell.
 */
async function checkNewMeeting(
  session: TeamsAuthSession,
  { meeting, call }: CreatePayload,
  deps?: TeamsApiDeps,
): Promise<Arrival | undefined> {
  const range = { fromMs: meeting.startAt - DAY_MS, toMs: meeting.endAt + DAY_MS };
  const joinUrl = asString(asRecord(call?.["links"])["join"]);
  const callKey = readCallKey(joinUrl);
  const own = (await listTeamsEvents(session, range, deps)).filter(
    (event) => event.isOrganizer && !event.isCancelled,
  );
  const sameCall = own.filter(
    (event) => callKey !== undefined && readCallKey(event.joinUrl) === callKey,
  );
  const sameTime = own.filter(
    (event) =>
      event.title === meeting.title &&
      isSameStart(event, meeting) &&
      isSameEnd(event, meeting) &&
      !isOtherCall(event.joinUrl, joinUrl) &&
      (meeting.withCall || readCallKey(event.joinUrl) === undefined) &&
      matchesAttendees(event, meeting.people) !== false,
  );
  const matchedByCall = sameCall.length > 0;
  const [found, ...others] = matchedByCall ? sameCall : sameTime;
  if (others.length > 0) return undefined;
  if (found !== undefined) {
    if (!matchedByCall && !(await verifyDetailAttendees(session, found, meeting.people, deps))) {
      return undefined;
    }
    return { hasArrived: true, made: describeMade(found) };
  }
  const isUnclear = own.some(
    (event) =>
      isSameName(event.title, meeting.title) &&
      (isSameStart(event, meeting) || !isOtherCall(event.joinUrl, joinUrl)),
  );
  return isUnclear ? undefined : { hasArrived: false };
}

/** The list of Teams shows no people, notes or reminders, and writes whole days its own way. */
async function checkChange(
  session: TeamsAuthSession,
  { target, change }: ChangePayload,
  deps?: TeamsApiDeps,
): Promise<Arrival | undefined> {
  const { title = target.title, startAt = target.startAt, endAt = target.endAt } = change;
  const { people, releasedRooms, description, reminderMinutes, isAllDay } = change;
  const hidden = [people, releasedRooms, description, reminderMinutes, isAllDay];
  const isMoved = startAt !== target.startAt || endAt !== target.endAt;
  if (hidden.some((value) => value !== undefined) || (target.isAllDay && isMoved)) return undefined;
  const event =
    (await findTeamsEvent(session, { ...target, title, startAt, endAt }, deps)) ??
    (await findTeamsEvent(session, target, deps));
  if (event === undefined) return undefined;
  const hasArrived =
    event.title === title &&
    (target.isAllDay ||
      (isSameSecond(event.startAt, startAt) && isSameSecond(event.endAt, endAt))) &&
    (change.locationName === undefined ||
      asString(event.raw["location"]) === change.locationName.trim());
  return { hasArrived };
}

async function checkAnswer(
  session: TeamsAuthSession,
  { target, answer, comment, proposed }: AnswerPayload,
  deps?: TeamsApiDeps,
): Promise<Arrival | undefined> {
  if (proposed !== undefined || comment !== "" || answer === target.rsvpStatus) return undefined;
  const event = await findTeamsEvent(session, target, deps);
  if (event !== undefined) return { hasArrived: event.answer === TEAMS_ANSWERS[answer] };
  const isGone = answer === "declined" && target.objectId !== undefined;
  return isGone ? { hasArrived: true } : undefined;
}

async function checkCancel(
  session: TeamsAuthSession,
  { target }: CancelPayload,
  deps?: TeamsApiDeps,
): Promise<Arrival | undefined> {
  const event = await findTeamsEvent(session, target, deps);
  if (event !== undefined) return { hasArrived: event.isCancelled };
  return target.objectId === undefined ? undefined : { hasArrived: true };
}

function check(
  session: TeamsAuthSession,
  payload: unknown,
  deps?: TeamsApiDeps,
): Promise<Arrival | undefined> {
  if (isCreate(payload)) {
    const { made } = payload;
    if (made !== undefined) return Promise.resolve({ hasArrived: true, made });
    return checkNewMeeting(session, payload, deps);
  }
  if (isChange(payload)) return checkChange(session, payload, deps);
  if (isAnswer(payload)) return checkAnswer(session, payload, deps);
  if (isCancel(payload)) return checkCancel(session, payload, deps);
  return Promise.resolve(undefined);
}

function finishConfirmedCreate(store: StoreDb, payload: unknown, arrival: Arrival): void {
  if (!isCreate(payload) || !arrival.hasArrived) return;
  const { icalUid } = arrival.made ?? {};
  if (icalUid) moveAttachedItems(store.db, payload.target.eventId, icalUid);
  if (payload.meeting.replacesEventId?.startsWith("ev-local-")) {
    deleteLocalCalendarEvent(store, payload.meeting.replacesEventId);
  }
  adoptCalendarIds(store.db);
}

async function settle(store: StoreDb, row: UncertainRow, deps?: TeamsApiDeps): Promise<void> {
  const identity = parseTeamsAccountId(row.account_id);
  if (identity === undefined) return;
  const session = await ensureTeamsSession(identity.tenantId, identity.oid, deps);
  const payload = parseJsonSafe<unknown>(row.payload_json, undefined);
  const arrival = await check(session, payload, deps);
  const isTooEarly = Date.now() - row.updated_at < SETTLE_AFTER_MS;
  if (arrival === undefined || (!arrival.hasArrived && isTooEarly)) return;
  const result = store.db
    .prepare(
      `UPDATE outbox SET state = ?, provider_ref = ?, updated_at = ?,
         payload_json = json_patch(payload_json, ?)
       WHERE id = ? AND state = 'uncertain' AND updated_at = ?`,
    )
    .run(
      arrival.hasArrived ? "confirmed" : "failed",
      arrival.hasArrived ? "teams-event:found" : "error:not_arrived",
      Date.now(),
      JSON.stringify(arrival.made === undefined ? {} : { made: arrival.made }),
      row.id,
      row.updated_at,
    );
  if (result.changes === 0) return;
  finishConfirmedCreate(store, payload, arrival);
  store.bumpRevision();
}

/**
 * Looks in the Teams calendar what became of everything Teams gave no clear answer about. It only
 * reads. What cannot be told from the calendar stays uncertain.
 */
export async function settleUncertainMeetings(
  store: StoreDb,
  deps?: TeamsApiDeps,
  isDue: (row: UncertainRow) => boolean = () => true,
): Promise<void> {
  if (!isTeamsSessionUnlocked()) return;
  const rows = sqlAll<UncertainRow>(
    store.db,
    `SELECT id, account_id, payload_json, updated_at FROM outbox
     WHERE state = 'uncertain' AND kind LIKE 'teams_meeting_%' AND updated_at > ?
       AND account_id IN (SELECT id FROM accounts WHERE enabled = 1)`,
    Date.now() - STOP_LOOKING_AFTER_MS,
  ).filter(isDue);
  for (const row of rows) await settle(store, row, deps).catch(() => undefined);
}

/**
 * Looks up what became of unclear sends one round at a time, less often the longer one takes. A
 * send that is no longer unclear is forgotten, and one that was tried again starts over.
 */
export class UncertainMeetingCheck {
  private readonly waits = new Map<string, { readonly until: number; readonly gapMs: number }>();
  private isLooking = false;

  async run(store: StoreDb): Promise<void> {
    if (this.isLooking) return;
    this.isLooking = true;
    const unclear = new Set<string>();
    try {
      await settleUncertainMeetings(store, undefined, (row) => {
        const attempt = `${row.id}@${String(row.updated_at)}`;
        unclear.add(attempt);
        return this.isDue(attempt);
      });
      for (const attempt of this.waits.keys()) {
        if (!unclear.has(attempt)) this.waits.delete(attempt);
      }
    } finally {
      this.isLooking = false;
    }
  }

  private readonly isDue = (attempt: string): boolean => {
    const now = Date.now();
    const wait = this.waits.get(attempt);
    if (wait !== undefined && now < wait.until) return false;
    const gapMs = Math.min(LONGEST_GAP_MS, wait === undefined ? FIRST_GAP_MS : wait.gapMs * 2);
    this.waits.set(attempt, { until: now + gapMs, gapMs });
    return true;
  };
}
