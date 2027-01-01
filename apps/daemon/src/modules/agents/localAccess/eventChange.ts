// @effect-diagnostics globalDate:off
import { removeJoinText } from "@airdust/shared/calendar/calendarLinks";

import {
  type ChangeableEvent,
  isSameTime,
  type UnchangeableReason,
} from "../../calendar/store/changeableEvent.ts";
import type { ScopedDb } from "../scoped/ScopedDb.ts";
import type { DraftEdit } from "../store/drafts/AgentDraftEdit.ts";
import type { EventChange } from "../store/drafts/AgentEventChange.ts";
import {
  ArgumentError,
  type CallArguments,
  readDate,
  readExactText,
  readId,
  readText,
  requireShort,
} from "./callArguments.ts";
import { describeDraft } from "./describeUse.ts";
import { describeEvent, draftEvent, sendEvent } from "./newEvent.ts";
import type { Operation } from "./ScopeGuard.ts";

const SECOND_MS = 1000;
const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const forbid = (message: string) => ({ ok: false, code: "forbidden", message }) as const;

const UNCHANGEABLE = {
  notFound: {
    ok: false,
    code: "notFound",
    message: "No event with that id is available. Ask for a new id with look",
  },
  notInCalendarYet: forbid("This event is not in the calendar yet, so it cannot be changed"),
  locked: forbid(
    "This event cannot be changed. It was cancelled, somebody else made it, or its calendar is read only",
  ),
  hasPeople: forbid(
    "Other people are in this event, and a change would reach them. Ask the person to change it",
  ),
} as const satisfies Record<UnchangeableReason, unknown>;

const NOT_HERE = forbid(
  "You may only read this calendar. Ask for draft or write with request_access",
);

/** Whether an argument was given, also when it is empty. */
export const has = (params: CallArguments, key: string) => (params[key] ?? undefined) !== undefined;

/** Reads text for one line. */
export const readLine = (params: CallArguments, key: string) =>
  readExactText(params, key).replace(/\s+/g, " ").trim();

/** What an event has now, in the calendar or in a draft. */
type EventNow = Pick<
  ChangeableEvent,
  "title" | "notes" | "startAt" | "endAt" | "isAllDay" | "locationName"
>;

/** Gives the start of the last day of an event of whole days. */
const readLastDay = ({ startAt, endAt }: Pick<EventNow, "startAt" | "endAt">) =>
  new Date(Math.max(startAt, endAt - 1)).setHours(0, 0, 0, 0);

/** Finds the last day of an event that is on as many days as before from its new first day. */
function moveLastDay(startAt: number, before: EventNow): number {
  const first = new Date(before.startAt).setHours(0, 0, 0, 0);
  const daysAfterFirst = Math.round((readLastDay(before) - first) / DAY_MS);
  const last = new Date(startAt);
  return last.setDate(last.getDate() + daysAfterFirst);
}

/** Reads whether the event is for whole days from now on, or nothing when no time is given. */
function readIsAllDay(params: CallArguments, before: EventNow): boolean | undefined {
  const given = [readText(params, "start"), readText(params, "end")].filter((text) => text !== "");
  if (given.length === 0) return undefined;
  const isAllDay = given.every((text) => DAY_RE.test(text));
  if (!isAllDay && given.some((text) => DAY_RE.test(text))) {
    throw new ArgumentError("Give start and end both with a time, or both without for whole days");
  }
  if (isAllDay !== before.isAllDay && given.length === 1) {
    throw new ArgumentError(
      "Give both start and end to turn an event into whole days, or whole days into times",
    );
  }
  return isAllDay;
}

/** Reads the new times. When only the start is given, the event lasts as long as before. */
function readNewTimes(params: CallArguments, before: EventNow) {
  const startAt = readDate(params, "start") ?? before.startAt;
  const end = readDate(params, "end");
  const isAllDay = readIsAllDay(params, before);
  if (isAllDay === undefined) return before;
  const lastDay = end ?? moveLastDay(startAt, before);
  const endAt = isAllDay
    ? new Date(lastDay).setHours(24, 0, 0, 0) - SECOND_MS
    : (end ?? startAt + before.endAt - before.startAt);
  if (endAt <= startAt) throw new ArgumentError("end has to be after start");
  const times = { startAt, endAt, isAllDay };
  return isSameTime(times, before) ? before : times;
}

function readNotes(params: CallArguments, { isChange }: { readonly isChange: boolean }): string {
  const given = readExactText(params, "text").replace(/\r\n?/g, "\n");
  return requireShort((isChange ? removeJoinText(given) : given).trim());
}

/** Completes what the connection gave with what the event has now. */
function readChange(
  params: CallArguments,
  before: EventNow,
  { isChange }: { readonly isChange: boolean },
): Omit<EventChange, "before"> {
  const isRenamed = has(params, "subject");
  const title = isRenamed ? readLine(params, "subject") : before.title;
  const { startAt, endAt, isAllDay } = readNewTimes(params, before);
  if (isRenamed && title === "") throw new ArgumentError("An event cannot be without a title");
  return {
    title,
    notes: has(params, "text") ? readNotes(params, { isChange }) : before.notes,
    event: {
      startAt,
      endAt,
      isAllDay,
      locationName: has(params, "place") ? readLine(params, "place") : before.locationName,
    },
  };
}

/** Reads what changes in the event of a draft. Notes that are not given keep their formatting. */
export function readEventEdit(
  params: CallArguments,
  now: EventNow,
  { isChange }: { readonly isChange: boolean },
): DraftEdit {
  const { title, notes, event } = readChange(params, now, { isChange });
  const isMoved = !isSameTime(event, now);
  if (isMoved && event.endAt <= Date.now()) {
    throw new ArgumentError("This time has passed already");
  }
  return { subject: title, event, message: has(params, "text") ? { text: notes } : undefined };
}

/** Reads the event and what changes in it, or says why the connection cannot change it. */
function readAsked(scoped: ScopedDb, params: CallArguments) {
  const before = scoped.calendar.findChangeable(readId(params, "the event to change"));
  if (typeof before === "string") return UNCHANGEABLE[before];
  if (scoped.levelIn(before.calendarId) === "read") return NOT_HERE;
  const calendar = scoped.accounts.find(({ id }) => id === before.calendarId);
  const change = readChange(params, before, { isChange: true });
  const notes = removeJoinText(change.notes).trim();
  return { ok: true, calendar, change: { before, ...change, notes } } as const;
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
