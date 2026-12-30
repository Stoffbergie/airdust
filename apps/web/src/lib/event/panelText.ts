import type {
  MeetingAnswer,
  MeetingNowView,
  MeetingProblem,
  MeetingSendView,
} from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { toDateKey } from "../calendarDates.ts";
import type { EventSpan } from "../calendarEventTimes.ts";
import { describeCountdown } from "../meetingTimes.ts";
import type { Clock } from "../useClock.ts";
import type { CalendarEventItem } from "../workspaceTypes.ts";
import { toFirstName } from "./eventPeople.ts";
import { formatLength, MINUTE_MS, nameDay, nameMoment } from "./formTimes.ts";

const SOON_MINUTES = 120;

const MAIL_PROBLEMS: Partial<Record<MeetingProblem, string>> = {
  not_found: "it is no longer in your calendar",
  not_arrived: "it is not in Sent",
  over: "it is over",
};

const PROBLEMS: Record<MeetingProblem, string> = {
  offline: "there was no connection",
  signed_out: "you are signed out of Teams",
  rate_limited: "Teams is busy",
  sending_off: "sending is off",
  calendar_changes_off: "calendar changes are off",
  not_found: "Teams no longer has this meeting",
  not_arrived: "it never reached Teams",
  over: "the meeting is over",
  changed_since: "the event was changed in the meantime",
  gone: "it is no longer in your calendar",
  not_organizer: "only the organiser can do that",
  refused: "Teams did not accept it",
  calendar: "Apple Calendar did not save it",
  mail: "Apple Mail did not send it",
  no_access: "the account, calendar or assistant may no longer do this",
};

/** Says in a few words what stopped a new event or its invites. */
export function nameEventProblem(reason: string | undefined): string {
  if (reason === "refused") return "it was refused";
  const problem = Object.entries(PROBLEMS).find(([known]) => known === reason);
  return problem?.[1] ?? "something went wrong";
}

const SENT_THINGS: Record<MeetingSendView["kind"], string> = {
  answer: "Your answer",
  create: "The invite",
  change: "Your change",
  cancel: "The cancellation",
};

/** What cannot work a second time either. */
const FINAL_PROBLEMS = new Set<MeetingProblem>([
  "not_found",
  "over",
  "changed_since",
  "gone",
  "not_organizer",
]);

/** What went wrong with the last thing that was sent, and what the button for it says. */
export interface SendTrouble {
  readonly text: string;
  readonly retryLabel?: string | undefined;
  /** Whether it can be looked at in the calendar instead. */
  readonly offersCalendar: boolean;
}

function explainFailure({ isByMail, problem }: MeetingSendView): string {
  if (isByMail !== true) return PROBLEMS[problem ?? "refused"];
  const actual = problem ?? "mail";
  return MAIL_PROBLEMS[actual] ?? PROBLEMS[actual];
}

function describeFailure(send: MeetingSendView): SendTrouble {
  const { problem } = send;
  const isFinal = problem !== undefined && FINAL_PROBLEMS.has(problem);
  return {
    text: `${SENT_THINGS[send.kind]} did not go out, because ${explainFailure(send)}`,
    retryLabel: isFinal ? undefined : "Try again",
    offersCalendar: isFinal || problem === undefined || problem === "refused",
  };
}

/** Says why something did not reach the others. Nothing is said about what is on its way or arrived. */
export function describeTrouble(send: MeetingSendView | undefined): SendTrouble | undefined {
  if (send === undefined) return undefined;
  return send.isOnlyInCalendar === true ? describeCalendarTrouble(send) : describeSendTrouble(send);
}

const CALENDAR_RESULTS: Partial<Record<MeetingSendView["kind"], readonly [string, string]>> = {
  answer: ["Your answer", "saved"],
  change: ["The event", "changed"],
};

/** The same for what only goes into the calendar. */
function describeCalendarTrouble({
  kind,
  state,
  problem,
}: MeetingSendView): SendTrouble | undefined {
  const [thing, done] = CALENDAR_RESULTS[kind] ?? ["The event", "added"];
  if (state === "uncertain") {
    return {
      text: `${thing} may not have been ${done}`,
      retryLabel: "Check again",
      offersCalendar: true,
    };
  }
  if (state === "waiting" && problem === "offline") {
    return { text: `${thing} is ${done} when you’re online`, offersCalendar: false };
  }
  if (state !== "held" && state !== "failed") return undefined;
  const isFinal = problem !== undefined && FINAL_PROBLEMS.has(problem);
  return {
    text: `${thing} was not ${done}, because ${nameEventProblem(problem)}`,
    retryLabel: isFinal ? undefined : "Try again",
    offersCalendar: isFinal || kind === "answer",
  };
}

function describeSendTrouble(send: MeetingSendView): SendTrouble | undefined {
  const { state, problem } = send;
  const thing = SENT_THINGS[send.kind];
  if (state === "waiting" && problem === "offline") {
    return { text: `${thing} goes out when you’re online`, offersCalendar: false };
  }
  if (state === "held") {
    return {
      text: `${thing} did not go out, because sending is off`,
      retryLabel: "Send",
      offersCalendar: false,
    };
  }
  if (state === "uncertain") {
    return {
      text: `${thing} may not have ${send.isByMail === true ? "gone out" : "reached Teams"}`,
      retryLabel: "Check again",
      offersCalendar: true,
    };
  }
  return state === "failed" ? describeFailure(send) : undefined;
}

/** The answer that is on its way, which shows as chosen until Teams refuses it. */
export function findChosenAnswer(send: MeetingSendView | undefined): MeetingAnswer | undefined {
  const isPending =
    send?.state === "waiting" || send?.state === "sending" || send?.state === "uncertain";
  return isPending ? send.answer : undefined;
}

/** Who made the event, by first name, or `You`. */
export function nameOrganizer(event: CalendarEventItem): string | undefined {
  const email = event.organizerEmail?.toLowerCase();
  const attendee = event.attendees.find((person) => person.email.toLowerCase() === email);
  if (attendee?.role === "You" || event.organizerName === "You") return "You";
  const name = attendee?.name ?? event.organizerName ?? "";
  return name === "" ? undefined : toFirstName({ name, email: "", initials: "", tint: "a" });
}

function describeCancelled(event: CalendarEventItem, { nowMs, useUtc }: Clock): string {
  const organizer = nameOrganizer(event);
  const said = organizer === undefined ? "Cancelled" : `${organizer} cancelled this`;
  if (event.changedAt === undefined) return said;
  const day = formatDayLabel(event.changedAt, nowMs, useUtc);
  const when = /^(?:Today|Yesterday)$/.test(day) ? day.toLowerCase() : `on ${day}`;
  return `${said} · updated ${when} at ${formatClock(event.changedAt, useUtc)}`;
}

/** The line under the title: how far away it is, what it was before, or who called it off. */
export function describeMoment(
  event: CalendarEventItem,
  times: EventSpan | undefined,
  { call, ...clock }: Clock & { readonly call?: MeetingNowView["call"] },
): string {
  const { nowMs, useUtc } = clock;
  if (event.isCancelled) return describeCancelled(event, clock);
  if (times !== undefined) {
    const isSameDay = toDateKey(event.startAt, useUtc) === toDateKey(times.startAt, useUtc);
    const time = event.isAllDay ? "All day" : formatClock(event.startAt, useUtc);
    if (isSameDay) return `Was ${time}`;
    return `Was ${formatDayLabel(event.startAt, nowMs, useUtc)}, ${time}`;
  }
  if (call?.startedAt !== undefined) {
    return `${describeCountdown(event, clock, call)}, started ${formatClock(call.startedAt, useUtc)}`;
  }
  const minutes = Math.ceil((event.startAt - nowMs) / MINUTE_MS);
  const isSoon = !event.isAllDay && minutes > 0 && minutes < SOON_MINUTES;
  return isSoon ? `Starts in ${formatLength(minutes)}` : describeCountdown(event, clock, call);
}

/** Writes when an event is, such as `Thu 10 Dec, 11:00 to 12:00`. */
export function describeWhen(times: EventSpan, todayKey: string, useUtc: boolean): string {
  const firstKey = toDateKey(times.startAt, useUtc);
  const lastKey = times.isAllDay
    ? toDateKey(Math.max(times.startAt, times.endAt - 1), useUtc)
    : toDateKey(times.endAt, useUtc);
  const firstDay = nameDay(firstKey, todayKey, "short");
  const lastDay = nameDay(lastKey, todayKey, "short");
  if (times.isAllDay) {
    return firstKey === lastKey ? `${firstDay}, All day` : `${firstDay} to ${lastDay}, All day`;
  }
  const end = `${firstKey === lastKey ? "" : `${lastDay}, `}${formatClock(times.endAt, useUtc)}`;
  return `${firstDay}, ${formatClock(times.startAt, useUtc)} to ${end}`;
}

/** Names a start by its time alone when it is on the day of the event. */
export function describeStart(
  startAt: number,
  event: Pick<CalendarEventItem, "startAt">,
  { todayKey, useUtc }: { readonly todayKey: string; readonly useUtc: boolean },
): string {
  const isSameDay = toDateKey(startAt, useUtc) === toDateKey(event.startAt, useUtc);
  return isSameDay ? formatClock(startAt, useUtc) : nameMoment(startAt, todayKey, useUtc);
}

/** Says that a moment is free, such as `You’re free on Thursday at 11:00`. */
export function describeFreeAgain(
  { startAt, isAllDay }: EventSpan,
  todayKey: string,
  useUtc: boolean,
): string {
  const [day = ""] = nameDay(toDateKey(startAt, useUtc), todayKey, "long").split(" ");
  const isNamed = /^(?:Today|Tomorrow)$/.test(day);
  const when = isNamed ? day.toLowerCase() : `on ${day}`;
  return `You’re free ${when}${isAllDay ? "" : ` at ${formatClock(startAt, useUtc)}`}`;
}
