// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, MeetingNowView } from "@airdust/contracts";
import { isAttended } from "@airdust/shared/calendarLayout";
import { findTeamsMeetingLink, findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { type CalendarViewContext, queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { formatLocalIso } from "./ScopedItem.ts";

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
  /** The account whose chats told it. */
  readonly seenIn: string;
}

/** A call, and when it was last looked at. */
interface KnownCall extends MeetingCall {
  readonly seenAtMs: number;
}

/** How long what was seen of a call is worth telling a connection. */
const FRESH_MS = 2 * MINUTE_MS;

/** More meetings than anyone has in the hours that count. */
const MAX_KNOWN_CALLS = 50;

/** By the link that names the chat of the meeting. Kept in memory, as calls go on without Airdust. */
const knownCalls = new Map<string, KnownCall>();

/** Remembers the call of a meeting. Returns whether something about it is new. */
export function rememberMeetingCall(chatLink: string, call: MeetingCall): boolean {
  const before = knownCalls.get(chatLink);
  knownCalls.set(chatLink, { ...call, seenAtMs: Date.now() });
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
  const calls = [...knownCalls].map(([link, call]) => [link, call.startedAtMs, call.endedAtMs]);
  return JSON.stringify(calls);
}

/** A meeting of about now, and what is known of its call. */
interface PlannedMeeting {
  readonly event: CalendarEventView;
  readonly joinUrl: string;
  readonly chatLink: string | undefined;
  readonly call: KnownCall | undefined;
}

/** Finds the call of this time of a meeting, as one that repeats has the same link each time. */
function findCallOf(
  { startAt, endAt }: Pick<CalendarEventView, "startAt" | "endAt">,
  chatLink = "",
): KnownCall | undefined {
  const call = knownCalls.get(chatLink);
  if (call === undefined) return undefined;
  const lastAtMs = call.endedAtMs ?? call.startedAtMs ?? 0;
  const { seenIn, seenAtMs } = call;
  const isEarlier = lastAtMs <= startAt - EARLY_MS;
  const isLater = (call.startedAtMs ?? 0) >= endAt;
  return isEarlier || isLater ? { seenIn, seenAtMs } : call;
}

function isOn(call: MeetingCall | undefined): boolean {
  return call?.startedAtMs !== undefined && call.endedAtMs === undefined;
}

/** Whether nothing is known of a call, or only that it had not begun some time ago. */
function isUnclear(call: KnownCall | undefined, nowMs: number): boolean {
  if (call === undefined) return true;
  return call.endedAtMs === undefined && nowMs - call.seenAtMs > FRESH_MS;
}

/** Whether a meeting has been held. A call that ended before the planned start was only a try. */
function isOver(
  { startAt }: Pick<CalendarEventView, "startAt">,
  call: MeetingCall | undefined,
): boolean {
  return (call?.endedAtMs ?? 0) > startAt;
}

/** What a connection is told of the call of a meeting. Without any of these it has not begun. */
export interface ScopedCall {
  readonly onSince?: string | undefined;
  readonly endedAt?: string | undefined;
}

/** Describes the call of a meeting of about now, when it was seen just now in one of these accounts. */
export function describeScopedCall(
  event: Parameters<typeof findTeamsMeetingLink>[0] & Pick<CalendarEventView, "startAt" | "endAt">,
  accountIds: ReadonlyArray<string>,
): ScopedCall | undefined {
  const nowMs = Date.now();
  if (event.startAt > nowMs + SOON_MS || event.endAt < nowMs - LONGEST_OVER_MS) return undefined;
  const call = findCallOf(event, findTeamsMeetingLink(event));
  if (call === undefined || nowMs - call.seenAtMs > FRESH_MS) return undefined;
  if (!accountIds.includes(call.seenIn)) return undefined;
  if (isOver(event, call)) return { endedAt: formatLocalIso(call.endedAtMs ?? 0) };
  return isOn(call) ? { onSince: formatLocalIso(call.startedAtMs ?? 0) } : {};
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
 * goes on or it is not clear whether it does. One that is over can be taken up again.
 */
export function listMeetingsToWatch(
  db: DatabaseSync,
  context: CalendarViewContext,
): ReadonlyArray<string> {
  const links = listPlannedMeetings(db, context)
    .filter(
      ({ event, call }) =>
        isOn(call) || isUnclear(call, context.nowMs) || context.nowMs < event.endAt + MINUTE_MS,
    )
    .flatMap(({ chatLink }) => chatLink ?? []);
  return [...new Set(links)];
}

/** Says when the call of a meeting began while it is on, or when it ended. */
function describeCall(event: CalendarEventView, call: MeetingCall): MeetingNowView["call"] {
  if (isOver(event, call)) return { endedAt: call.endedAtMs };
  return isOn(call) ? { startedAt: call.startedAtMs } : {};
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
