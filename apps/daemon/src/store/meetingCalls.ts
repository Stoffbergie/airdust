import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, MeetingNowView } from "@airdust/contracts";
import { isAttended } from "@airdust/shared/calendarLayout";
import { findTeamsMeetingLink, findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { type CalendarViewContext, queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";

const MINUTE_MS = 60_000;
/** How long before its start a meeting is about to start, with the whole fifth minute. */
const SOON_MS = 6 * MINUTE_MS;
/** How long a call that nobody told the end of can go on after its planned end. */
const LONGEST_OVER_MS = 2 * 60 * MINUTE_MS;
/** How early people can go in and still be in the meeting that is planned. */
const EARLY_MS = 60 * MINUTE_MS;

/** What is known of the last call of a meeting. */
export interface MeetingCall {
  /** When it began, or nothing when there was none yet or that is too far back. */
  readonly startedAtMs?: number | undefined;
  /** When it ended, or nothing while it is on. */
  readonly endedAtMs?: number | undefined;
}

/** More meetings than anyone has in the hours that count. */
const MAX_KNOWN_CALLS = 50;

/** By the link that names the chat of the meeting. Kept in memory, as calls go on without Airdust. */
const knownCalls = new Map<string, MeetingCall>();

/** Remembers the call of a meeting. Returns whether something about it is new. */
export function rememberMeetingCall(chatLink: string, call: MeetingCall): boolean {
  const before = knownCalls.get(chatLink);
  knownCalls.set(chatLink, call);
  const [oldestLink = chatLink] = knownCalls.keys();
  if (knownCalls.size > MAX_KNOWN_CALLS) knownCalls.delete(oldestLink);
  const isSame = before?.startedAtMs === call.startedAtMs && before?.endedAtMs === call.endedAtMs;
  return before === undefined || !isSame;
}

/** Forgets a call that cannot be seen anymore. Returns whether anything was known of it. */
export function forgetMeetingCall(chatLink: string): boolean {
  return knownCalls.delete(chatLink);
}

/** Says what is known of all calls, as what depends on them has to be read again when it changes. */
export function describeMeetingCalls(): string {
  return JSON.stringify([...knownCalls]);
}

/** A meeting of about now, and what is known of its call. */
interface PlannedMeeting {
  readonly event: CalendarEventView;
  readonly joinUrl: string;
  readonly chatLink: string | undefined;
  readonly call: MeetingCall | undefined;
}

/** Finds the call of this time of a meeting, as one that repeats has the same link each time. */
function findCallOf({ startAt }: CalendarEventView, chatLink = ""): MeetingCall | undefined {
  const call = knownCalls.get(chatLink);
  const lastAtMs = call?.endedAtMs ?? call?.startedAtMs ?? 0;
  return call !== undefined && lastAtMs <= startAt - EARLY_MS ? {} : call;
}

function isOn(call: MeetingCall | undefined): boolean {
  return call?.startedAtMs !== undefined && call.endedAtMs === undefined;
}

/** Lists the meetings that can be on or are about to start, also the ones that seem to be over. */
function listPlannedMeetings(
  db: DatabaseSync,
  context: CalendarViewContext,
): ReadonlyArray<PlannedMeeting> {
  const { nowMs } = context;
  const range = { rangeStartMs: nowMs - LONGEST_OVER_MS, rangeEndMs: nowMs + SOON_MS };
  const events = queryVisibleCalendarEvents(db, { ...context, ...range });
  const oncePerEvent = new Map(events.toReversed().map((event) => [event.id, event]));
  return [...oncePerEvent.values()]
    .filter((event) => !event.isAllDay && isAttended(event))
    .flatMap((event) => {
      const joinUrl = findVideoCallUrl(event);
      const chatLink = findTeamsMeetingLink(event);
      const call = findCallOf(event, chatLink);
      return joinUrl === undefined ? [] : [{ event, joinUrl, chatLink, call }];
    });
}

/**
 * Lists the links of the meetings to look at: until just after their end, and longer while the call
 * goes on or nothing is known of it. One that is over can be taken up again.
 */
export function listMeetingsToWatch(
  db: DatabaseSync,
  context: CalendarViewContext,
): ReadonlyArray<string> {
  const links = listPlannedMeetings(db, context)
    .filter(
      ({ event, call }) =>
        call === undefined || isOn(call) || context.nowMs < event.endAt + MINUTE_MS,
    )
    .flatMap(({ chatLink }) => chatLink ?? []);
  return [...new Set(links)];
}

/** A call that ended before the planned start was only a try, so the meeting can still begin. */
function describeCall(
  { startAt }: CalendarEventView,
  { startedAtMs, endedAtMs }: MeetingCall,
): MeetingNowView["call"] {
  if (endedAtMs === undefined) return { startedAt: startedAtMs };
  return endedAtMs > startAt ? { endedAt: endedAtMs } : {};
}

/**
 * Lists the meetings that are on, about to start or go on past their end, the ones held first.
 * Gives the same for the whole minute, unless something about a call changes.
 */
export function queryMeetingsNow(
  db: DatabaseSync,
  context: CalendarViewContext,
): ReadonlyArray<MeetingNowView> {
  const nowMs = Math.floor(context.nowMs / MINUTE_MS) * MINUTE_MS;
  return listPlannedMeetings(db, { ...context, nowMs })
    .filter(({ event, call }) => nowMs < event.endAt || isOn(call))
    .toSorted(
      (a, b) => Number(isOn(b.call)) - Number(isOn(a.call)) || a.event.startAt - b.event.startAt,
    )
    .map(({ event, joinUrl, call }) => ({
      eventId: event.id,
      title: event.title,
      startAt: event.startAt,
      endAt: event.endAt,
      joinUrl,
      call: call && describeCall(event, call),
    }));
}
