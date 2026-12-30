// @effect-diagnostics globalDate:off
import type { ScopedDb } from "../store/ScopedDb.ts";
import { formatLocalIso } from "../store/ScopedItem.ts";
import {
  ArgumentError,
  readChoice,
  readDate,
  readExactText,
  readSwitch,
  readText,
  requireShort,
} from "./callArguments.ts";
import { describeDraft, describeSentEvent } from "./describeUse.ts";
import { oneLine } from "./look/plainLines.ts";
import { GOES_OUT_SOON, SENDING_OFF } from "./newMessage.ts";
import type { Operation } from "./ScopeGuard.ts";

const SECOND_MS = 1000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const PROBLEMS = {
  badAddress: "on has to be the mail addresses of who to invite, with commas between them",
  noTeams:
    "This calendar cannot make a Teams call. look accounts says which can. Or leave teams out",
  noInvites:
    "Airdust knows no account to invite people from for this calendar. Leave on out, or use another calendar",
  whichSender:
    "This calendar can invite people from more than one account, and only the person can choose. Leave a draft with event",
  alreadyWaiting: "Your draft of this event is still waiting for the person to look at it",
  alreadySent:
    "You asked for an event with this title and start already, so nothing was added again. status says what became of that one. Leave a draft with event if it was stopped and is still needed",
} as const;

const CHANGES_OFF = {
  ok: false,
  code: "forbidden",
  message:
    "Calendar changes are turned off in Airdust, so nothing was added. Ask the person to turn them on in Settings",
} as const;

type Calendar = ScopedDb["accounts"][number];

const forbid = (message: string) => ({ ok: false, code: "forbidden", message }) as const;

/** Says why a connection cannot write in a calendar, or nothing when it can. */
function findObstacle(scoped: ScopedDb, calendar: Calendar) {
  if (calendar.source !== "calendar") {
    throw new ArgumentError("account has to be a calendar. look accounts lists them");
  }
  if (calendar.readOnly) {
    return forbid(
      "Apple Calendar allows no changes to this calendar, because it is subscribed to or shared to read only. More access does not help. Use another calendar",
    );
  }
  if (scoped.levelIn(calendar.id) !== "read") return undefined;
  return forbid("You may only read this calendar. Ask for draft or write with request_access");
}

/** Finds the calendar that is meant. It has to be named when several can be written in. */
function readCalendar(scoped: ScopedDb, params: Record<string, unknown>): Calendar | undefined {
  const name = readText(params, "account");
  if (name === "") {
    const [only, ...others] = scoped.accounts.filter(
      ({ id, source, readOnly }) =>
        source === "calendar" && !readOnly && scoped.levelIn(id) !== "read",
    );
    if (others.length === 0) return only;
    const names = [only, ...others].map((one) => oneLine(one?.name ?? "")).join(", ");
    throw new ArgumentError(`Say in account which calendar: ${names}`);
  }
  const [named, ...others] = scoped.accounts.filter((one) => oneLine(one.name) === oneLine(name));
  if (named !== undefined && others.length === 0) return named;
  const id = readChoice(
    params,
    "account",
    scoped.accounts.map((one) => one.id),
  );
  return scoped.accounts.find((one) => one.id === id);
}

/** Reads when an event is. Two days without a time make it last from the first through the last. */
function readTimes(params: Record<string, unknown>) {
  const [start, end] = [readText(params, "start"), readText(params, "end")];
  const isAllDay = DAY_RE.test(start);
  const startAt = readDate(params, "start");
  const lastAt = isAllDay && end === "" ? startAt : readDate(params, "end");
  if (startAt === undefined || lastAt === undefined) {
    throw new ArgumentError("Give start and end, like 2026-12-08T14:00 or 2026-12-08T14:00+02:00");
  }
  if (end !== "" && DAY_RE.test(end) !== isAllDay) {
    throw new ArgumentError("Give start and end both with a time, or both without for whole days");
  }
  const endAt = isAllDay ? new Date(lastAt).setHours(24, 0, 0, 0) - SECOND_MS : lastAt;
  if (endAt <= startAt) throw new ArgumentError("end has to be after start");
  if (endAt <= Date.now()) throw new ArgumentError("This time has passed already");
  return { startAt, endAt, isAllDay };
}

function readEvent(params: Record<string, unknown>, calendarId: string) {
  const title = readExactText(params, "subject").replace(/\s+/g, " ").trim();
  if (title === "") throw new ArgumentError("Give the event a title in subject");
  return {
    calendarId,
    title,
    notes: requireShort(readExactText(params, "text").replace(/\r\n?/g, "\n").trim()),
    people: readText(params, "to"),
    event: {
      ...readTimes(params),
      locationName: readExactText(params, "place").replace(/\s+/g, " ").trim(),
      withCall: readSwitch(params, "teams"),
    },
  };
}

/** Says when and where an event is, for the connection that wrote it. */
export function describeEvent(
  calendar: Pick<Calendar, "name">,
  { event }: Pick<ReturnType<typeof readEvent>, "event">,
) {
  const { startAt, endAt, isAllDay, locationName, withCall } = event;
  const write = (timestampMs: number) =>
    isAllDay ? formatLocalIso(timestampMs).slice(0, 10) : formatLocalIso(timestampMs);
  return {
    calendar: calendar.name,
    start: write(startAt),
    end: write(isAllDay ? Math.max(startAt, endAt - 1) : endAt),
    place: locationName || undefined,
    teams: withCall || undefined,
  };
}

type AskedEvent =
  | { readonly ok: true; readonly calendar: Calendar; readonly asked: ReturnType<typeof readEvent> }
  | ReturnType<typeof forbid>;

/** Reads the event and its calendar, or says why the connection cannot write there. */
function readAsked(scoped: ScopedDb, params: Record<string, unknown>): AskedEvent {
  const calendar = readCalendar(scoped, params);
  if (calendar === undefined) {
    return forbid(
      "There is no calendar you may write in. look accounts says why. Ask with request_access",
    );
  }
  const obstacle = findObstacle(scoped, calendar);
  if (obstacle !== undefined) return obstacle;
  return { ok: true, calendar, asked: readEvent(params, calendar.id) };
}

const NOT_HERE = forbid("You may not write in this calendar. look accounts says where you may");

/** Leaves a new event waiting for the person, who has it added and its people invited or not. */
export const draftEvent: Operation = (scoped, params) => {
  const request = readAsked(scoped, params);
  if (!request.ok) return request;
  const { calendar, asked } = request;
  const outcome = scoped.messages.draftEvent(asked);
  if (!outcome.ok) {
    if (outcome.problem === "notAllowedHere") return NOT_HERE;
    throw new ArgumentError(PROBLEMS[outcome.problem]);
  }
  const { id, accountId, subject, people } = outcome;
  const state = "waiting for the person to approve it. Nobody is invited before that";
  return {
    ok: true,
    data: { id, accountId, title: subject, ...describeEvent(calendar, asked), people, state },
    use: describeDraft(outcome),
  };
};

/** Adds an event and invites its people without asking, after the time to stop it. */
export const sendEvent: Operation = (scoped, params) => {
  const request = readAsked(scoped, params);
  if (!request.ok) return request;
  const { calendar, asked } = request;
  if (scoped.levelIn(calendar.id) !== "write") {
    return forbid(
      "You may not add events to this calendar by yourself. Leave a draft with event, or ask with request_access",
    );
  }
  const outcome = scoped.messages.sendEvent(asked);
  if (!outcome.ok) {
    const { problem } = outcome;
    if (problem === "sendingOff") return SENDING_OFF;
    if (problem === "changesOff") return CHANGES_OFF;
    if (problem === "notAllowedHere") return NOT_HERE;
    const earlier = "id" in outcome ? `. The id of that one is ${outcome.id}` : "";
    throw new ArgumentError(`${PROBLEMS[problem]}${earlier}`);
  }
  const { id, accountId, subject, people } = outcome;
  return {
    ok: true,
    data: {
      id,
      accountId,
      title: subject,
      ...describeEvent(calendar, asked),
      people,
      state: GOES_OUT_SOON,
    },
    use: describeSentEvent(outcome),
  };
};
