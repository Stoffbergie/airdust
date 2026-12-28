// @effect-diagnostics globalDate:off
import * as Schema from "effect/Schema";

import {
  isAppleUid,
  type MadeMeeting,
  type MeetingTarget,
  toSeriesUid,
} from "../../store/meetingPayload.ts";
import { DAY_MS } from "../../store/queryRows.ts";
import { asRecord, asString } from "../jsonValue.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { isTeamsApiError } from "./teamsHttp.ts";

const PAGE_SIZE = 200;
const MAX_PAGES = 10;
const HAS_ZONE_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
/** Teams can write the date of one meeting of a series in the id that the whole series has. */
const DATED_UID_RE = /^(040000008200e00074c5b7101a82e008)[0-9a-f]{8}/;
const CALL_KEY_RE = /19:meeting_[^@/?]+@thread\.v2|\/meet\/\d{6,}/i;

/** Teams gave only a part of the calendar, so what is not in it can still be there. */
class PartialCalendarError extends Schema.TaggedError<PartialCalendarError>()(
  "PartialCalendarError",
  {},
) {}

export const isPartialCalendar = Schema.is(PartialCalendarError);

/** One event the way Teams keeps it. `raw` is all of it, to write it back without losing anything. */
export interface TeamsCalendarEvent {
  readonly objectId: string;
  readonly icalUid: string;
  readonly uids: ReadonlyArray<string>;
  readonly title: string;
  readonly startAt: number;
  readonly endAt: number;
  readonly organizerAddress: string;
  readonly isOrganizer: boolean;
  readonly isCancelled: boolean;
  readonly answer: string;
  readonly joinUrl: string;
  readonly seriesId: string;
  readonly raw: Record<string, unknown>;
}

/** Reads a time of Teams, which is in UTC when it does not say so. */
export function readTeamsTime(value: unknown): number {
  const text = asString(value);
  return Date.parse(HAS_ZONE_RE.test(text) ? text : `${text.slice(0, 19)}Z`);
}

function toComparableUid(icalUid: string): string {
  return toSeriesUid(icalUid).replace(DATED_UID_RE, "$100000000");
}

export function parseTeamsEvent(value: unknown): TeamsCalendarEvent {
  const raw = asRecord(value);
  const icalUid = asString(raw["iCalUid"]) || asString(raw["iCalUID"]);
  return {
    objectId: asString(raw["objectId"]),
    icalUid,
    uids: [icalUid, asString(raw["cleanGlobalObjectId"])]
      .filter((uid) => uid !== "")
      .map(toComparableUid),
    title: asString(raw["subject"]),
    startAt: readTeamsTime(raw["startTime"]),
    endAt: readTeamsTime(raw["endTime"]),
    organizerAddress: asString(raw["organizerAddress"]).toLowerCase(),
    isOrganizer: raw["isOrganizer"] === true,
    isCancelled: raw["isCancelled"] === true,
    answer: asString(raw["myResponseType"]),
    joinUrl: asString(raw["skypeTeamsMeetingUrl"]),
    seriesId: asString(raw["seriesMasterId"]),
    raw,
  };
}

/** What to remember of an event that Teams made. An empty id counts as none. */
export function describeMade(event: TeamsCalendarEvent, joinUrl = event.joinUrl): MadeMeeting {
  return {
    objectId: event.objectId || undefined,
    icalUid: event.icalUid || undefined,
    joinUrl: joinUrl || undefined,
  };
}

/** The part of a join link that names the call, whichever way the link was written. */
export function readCallKey(joinUrl: string | undefined): string | undefined {
  if (joinUrl === undefined) return undefined;
  let link = joinUrl;
  try {
    link = decodeURIComponent(joinUrl);
  } catch {
    link = joinUrl;
  }
  return CALL_KEY_RE.exec(link)?.[0].toLowerCase();
}

/** Whether two links are of two calls. Links of a different form can still be of the same one. */
export function isOtherCall(joinUrl: string | undefined, otherUrl: string | undefined): boolean {
  const key = readCallKey(joinUrl);
  const otherKey = readCallKey(otherUrl);
  if (key === undefined || otherKey === undefined || key === otherKey) return false;
  return key.startsWith("/meet/") === otherKey.startsWith("/meet/");
}

/** Reads all pages. A full page that does not say where the next one is may not be everything. */
async function readRows(
  session: TeamsAuthSession,
  path: string,
  deps?: TeamsApiDeps,
): Promise<ReadonlyArray<unknown>> {
  const rows: Array<unknown> = [];
  let url = `${session.middleTier}/${path}`;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await requestTeams(
      session,
      { operation: "calendar", url, signIn: "people" },
      deps,
    );
    const data = asRecord(await response.json());
    if (!Array.isArray(data["value"])) throw new Error("Teams gave no usable calendar");
    rows.push(...data["value"]);
    url = asString(data["@odata.nextLink"]) || asString(data["nextLink"]);
    if (url === "" && data["value"].length < PAGE_SIZE) return rows;
    if (!url.startsWith(`${session.middleTier}/`)) break;
  }
  throw new PartialCalendarError();
}

/** Lists what is in the account's own calendar. Older sign-ins only answer the older request. */
export async function listTeamsEvents(
  session: TeamsAuthSession,
  range: { readonly fromMs: number; readonly toMs: number },
  deps?: TeamsApiDeps,
): Promise<Array<TeamsCalendarEvent>> {
  const from = encodeURIComponent(new Date(range.fromMs).toISOString());
  const to = encodeURIComponent(new Date(range.toMs).toISOString());
  const rows = await readRows(
    session,
    `v2.1/me/calendars/calendarView?startDate=${from}&endDate=${to}&$top=${String(PAGE_SIZE)}&$orderby=${encodeURIComponent("startTime asc")}`,
    deps,
  ).catch((err: unknown) => {
    const isUnknownRequest = isTeamsApiError(err) && [400, 403, 404, 405].includes(err.status);
    if (!isUnknownRequest) throw err;
    return readRows(session, `beta/me/calendarEvents?StartDate=${from}&EndDate=${to}`, deps);
  });
  return rows.map(parseTeamsEvent).filter((event) => event.objectId !== "");
}

/**
 * The midnight a whole day starts at on this Mac. Teams also writes that midnight in UTC. Any other
 * time is not the start of a day here.
 */
export function toMidnight(ms: number): number | undefined {
  const date = new Date(ms);
  if (date.getHours() * 60 + date.getMinutes() === 0) return ms;
  if (ms % DAY_MS !== 0) return undefined;
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()).getTime();
}

/** Whether an event starts when it should, which for whole days is on the same date. */
export function isSameStart(
  event: TeamsCalendarEvent,
  target: Pick<MeetingTarget, "startAt" | "isAllDay">,
): boolean {
  if (target.isAllDay) return toMidnight(event.startAt) === target.startAt;
  return Math.abs(event.startAt - target.startAt) < 60_000;
}

/**
 * Finds the Teams copy of an event by the id it was found with before, else by the id of the
 * invite. Only where one of them has no id that the other knows do its call, or title, organiser
 * and start together, count. Two that fit equally well count as none.
 */
function matchTeamsEvent(
  events: ReadonlyArray<TeamsCalendarEvent>,
  target: MeetingTarget,
): TeamsCalendarEvent | undefined {
  const foundBefore = events.find((event) => event.objectId === target.objectId);
  if (foundBefore !== undefined) return foundBefore;
  const uid = toComparableUid(target.icalUid);
  const sameId = events.filter((event) => event.uids.includes(uid));
  const [onlyOne, ...others] = sameId;
  if (onlyOne !== undefined && others.length === 0 && !target.isRecurring) return onlyOne;
  const atThisTime = events.filter((event) => isSameStart(event, target));
  const callKey = readCallKey(target.joinUrl);
  const isUnknownToTeams = uid === "" || isAppleUid(target.icalUid);
  const hasNoOtherId = (event: TeamsCalendarEvent) => isUnknownToTeams || event.uids.length === 0;
  const attempts: ReadonlyArray<(event: TeamsCalendarEvent) => boolean> = [
    (event) => event.uids.includes(uid),
    (event) =>
      hasNoOtherId(event) && callKey !== undefined && readCallKey(event.joinUrl) === callKey,
    (event) =>
      hasNoOtherId(event) &&
      !isOtherCall(event.joinUrl, target.joinUrl) &&
      event.title === target.title.trim() &&
      event.organizerAddress === target.organizerEmail.toLowerCase(),
  ];
  for (const fits of attempts) {
    const found = atThisTime.filter(fits);
    if (found.length === 1) return found[0];
  }
  return undefined;
}

/** Looks an event up in the calendar of this account. */
export async function findTeamsEvent(
  session: TeamsAuthSession,
  target: MeetingTarget,
  deps?: TeamsApiDeps,
): Promise<TeamsCalendarEvent | undefined> {
  const range = { fromMs: target.startAt - DAY_MS, toMs: target.endAt + DAY_MS };
  return matchTeamsEvent(await listTeamsEvents(session, range, deps), target);
}
