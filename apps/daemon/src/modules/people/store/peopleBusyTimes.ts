// @effect-diagnostics globalDate:off
import type { BusyEvent, BusyStretch } from "@airdust/contracts";
import { timeOnDay } from "@airdust/shared/inbox/inboxTime";

import { toPersonKey } from "./personPictures.ts";

interface AskedDay {
  readonly dayMs: number;
  readonly atMs: number;
  /** Absent when they do not share when they are busy. */
  readonly busy: ReadonlyArray<BusyEvent> | undefined;
}

const ASK_AGAIN_AFTER_MS = 10 * 60_000;
/** What takes longer is an entry for the whole day, also one from another time zone. */
const LONGEST_MEETING_MS = 12 * 60 * 60_000;

/** By account and person. Lives in memory only, like whether they are there. */
const dayByPerson = new Map<string, AskedDay>();

function toDayKey(accountId: string, personId: string): string {
  return `${accountId} ${toPersonKey(personId)}`;
}

function readToday(accountId: string, personId: string): AskedDay | undefined {
  const day = dayByPerson.get(toDayKey(accountId, personId));
  return day?.dayMs === timeOnDay(Date.now(), {}) ? day : undefined;
}

/** Makes one stretch of the events that follow each other without a break. */
function joinStretches(busy: ReadonlyArray<BusyEvent>): ReadonlyArray<BusyStretch> {
  const joined: Array<BusyStretch> = [];
  for (const event of busy.toSorted((a, b) => a.startAt - b.startAt)) {
    const { startAt, endAt } = event;
    const last = joined.at(-1);
    if (last === undefined || startAt > last.endAt) {
      joined.push({ startAt, endAt, events: [event] });
    } else {
      joined[joined.length - 1] = {
        startAt: last.startAt,
        endAt: Math.max(last.endAt, endAt),
        events: [...last.events, event],
      };
    }
  }
  return joined;
}

/** Notes that someone's day is being asked for. What was known of it stays until the answer. */
export function noteBusyDayAsked(accountId: string, personId: string): void {
  dayByPerson.set(toDayKey(accountId, personId), {
    dayMs: timeOnDay(Date.now(), {}),
    atMs: Date.now(),
    busy: readToday(accountId, personId)?.busy,
  });
}

/** Remembers when someone is busy on the day that was asked for, or that they do not share it. */
export function rememberBusyDay(
  accountId: string,
  personId: string,
  day: Pick<AskedDay, "dayMs" | "busy">,
): void {
  dayByPerson.set(toDayKey(accountId, personId), { ...day, atMs: Date.now() });
}

/** Whether it is time to ask when someone is busy today. */
export function isBusyDayDue(accountId: string, personId: string): boolean {
  const day = readToday(accountId, personId);
  return day === undefined || Date.now() - day.atMs >= ASK_AGAIN_AFTER_MS;
}

/**
 * Until when someone who is in a meeting stays in one without a break, when that is known. An entry
 * for the whole day says nothing about that.
 */
export function findBusyUntil(
  accountId: string,
  personId: string,
  atMs: number,
): number | undefined {
  const day = readToday(accountId, personId);
  if (day?.busy === undefined) return undefined;
  const meetings = day.busy.filter(
    ({ startAt, endAt, status }) => status === "busy" && endAt - startAt <= LONGEST_MEETING_MS,
  );
  return joinStretches(meetings).find(({ startAt, endAt }) => startAt <= atMs && atMs < endAt)
    ?.endAt;
}

/**
 * What someone has in their calendar today, earliest first, when that is known. Also what they did
 * not accept yet.
 */
export function listBusyToday(
  accountId: string,
  personId: string,
): ReadonlyArray<BusyStretch> | undefined {
  const taken = readToday(accountId, personId)?.busy;
  return taken && joinStretches(taken);
}
