// @effect-diagnostics globalDate:off
import type { EventChange } from "../store/AgentEventChange.ts";
import type { ChangeableEvent, UnchangeableReason } from "../store/changeableEvent.ts";
import type { ScopedDb } from "../store/ScopedDb.ts";
import { formatLocalIso } from "../store/ScopedItem.ts";
import {
  ArgumentError,
  type CallArguments,
  readExactText,
  readId,
  readText,
  requireShort,
} from "./callArguments.ts";
import { describeDraft } from "./describeUse.ts";
import { describeEvent, draftEvent, readTimes, sendEvent } from "./newEvent.ts";
import type { Operation } from "./ScopeGuard.ts";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const forbid = (message: string) => ({ ok: false, code: "forbidden", message }) as const;

const UNCHANGEABLE = {
  notFound: {
    ok: false,
    code: "notFound",
    message: "No event with that id is available. Ask for a new id with look",
  },
  notInCalendarYet: forbid("This event is still on its way to the calendar. Try again in a minute"),
  notTheirs: forbid("The person cannot change this event, because somebody else made it"),
  hasPeople: forbid(
    "Other people are in this event, and a change would reach them. Ask the person to change it",
  ),
} as const satisfies Record<UnchangeableReason, unknown>;

const NOT_HERE = forbid(
  "You may only read this calendar. Ask for draft or write with request_access",
);

const has = (params: CallArguments, key: string) => (params[key] ?? undefined) !== undefined;

const readLine = (params: CallArguments, key: string) =>
  readExactText(params, key).replace(/\s+/g, " ").trim();

/** Writes a time the way it is given in a call, with only the day for whole days. */
function writeTime(timestampMs: number, isDay: boolean): string {
  const iso = formatLocalIso(timestampMs);
  return isDay ? iso.slice(0, 10) : iso;
}

/** Reads the new times. When only the start is given, the event lasts as long as before. */
function readNewTimes(params: CallArguments, before: ChangeableEvent) {
  const { startAt, endAt, isAllDay } = before;
  if (!has(params, "start") && !has(params, "end")) return { startAt, endAt, isAllDay };
  const start = readText(params, "start") || writeTime(startAt, isAllDay);
  const end = readText(params, "end");
  if (end !== "" || DAY_RE.test(start) !== isAllDay) return readTimes({ start, end });
  const first = readTimes({
    start,
    end: isAllDay ? "" : writeTime(Date.parse(start) + endAt - startAt, false),
  });
  if (!isAllDay) return first;
  const dayCount = Math.round((endAt - startAt) / 86_400_000);
  const last = new Date(first.startAt);
  last.setDate(last.getDate() + Math.max(dayCount, 1) - 1);
  return readTimes({ start, end: writeTime(last.getTime(), true) });
}

/** Completes what the connection gave with what the event has now. */
function readChange(params: CallArguments, before: ChangeableEvent): EventChange {
  const title = has(params, "subject") ? readLine(params, "subject") : before.title;
  if (title === "") throw new ArgumentError("An event cannot be without a title");
  return {
    before,
    title,
    notes: has(params, "text")
      ? requireShort(readExactText(params, "text").replace(/\r\n?/g, "\n").trim())
      : before.notes,
    event: {
      ...readNewTimes(params, before),
      locationName: has(params, "place") ? readLine(params, "place") : before.locationName,
    },
  };
}

/** Reads the event and what changes in it, or says why the connection cannot change it. */
function readAsked(scoped: ScopedDb, params: CallArguments) {
  const before = scoped.calendar.findChangeable(readId(params, "the event to change"));
  if (typeof before === "string") return UNCHANGEABLE[before];
  if (scoped.levelIn(before.calendarId) === "read") return NOT_HERE;
  const calendar = scoped.accounts.find(({ id }) => id === before.calendarId);
  return { ok: true, calendar, change: readChange(params, before) } as const;
}

/** Leaves a change to an event waiting for the person. Only what is given changes. */
const draftEventChange: Operation = (scoped, params) => {
  const asked = readAsked(scoped, params);
  if (!asked.ok) return asked;
  const { calendar, change } = asked;
  const outcome = scoped.messages.draftEventChange(change);
  if (!outcome.ok) {
    if (outcome.problem === "notAllowedHere") return NOT_HERE;
    throw new ArgumentError("The event has all of this already, so there is nothing to change");
  }
  const { id, accountId, subject } = outcome;
  const event = { ...change.event, withCall: false };
  return {
    ok: true,
    data: {
      id,
      accountId,
      title: subject,
      ...describeEvent({ name: calendar?.name ?? "" }, { event }),
      notes: change.notes,
      changes: change.before.isRepeating ? "only this date of the repeating event" : undefined,
      state: "waiting for the person to approve it. The event stays as it is before that",
    },
    use: describeDraft(outcome),
  };
};

/** What leaves an event, or a change to one, for the person to approve. */
export const EVENT_DRAFTS: Readonly<Record<string, Operation>> = {
  "drafts.event": draftEvent,
  "drafts.eventChange": draftEventChange,
};

/** What does so without asking. */
export const EVENT_SENDS: Readonly<Record<string, Operation>> = { "events.send": sendEvent };
