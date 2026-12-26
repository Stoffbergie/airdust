import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { formatLocalGmtOffset, toDateKey } from "./calendarDates.ts";
import { formatHourOfDay } from "./meetingTimes.ts";
import type { RsvpHorizonView } from "./workspaceTypes.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

type MeetingAsk = NonNullable<RsvpHorizonView["ask"]>;
type LaneBlock = RsvpHorizonView["laneBlocks"][number];

/** The name to call the organiser by. */
export function nameOrganizer({ organizerName, organizerEmail }: RsvpHorizonView): string {
  const fullName = organizerName ?? organizerEmail ?? "";
  const [lastName = "", firstNames = lastName] = fullName.split(",");
  return firstNames.trim().split(/[\s@]/)[0] ?? fullName;
}

/** What a question says about time, as the person reads it. */
export interface QuestionWords {
  readonly askedTime: string;
  readonly meetingTime: string;
  readonly day: string;
  /** Whose clock the times are on. */
  readonly clock: string;
}

/** The moment that an hour of the day stands for, on the day of the meeting. */
export function toStartAt(meeting: RsvpHorizonView, fromHour: number, hour: number): number {
  return meeting.startAt + Math.round((hour - fromHour) * HOUR_MS);
}

/** Names a day by its date, never as `Tomorrow`, as it can be read on another day. */
function nameDay(startAt: number, useUtc: boolean): string {
  return formatDayLabel(startAt, startAt - 3 * DAY_MS, useUtc);
}

/** Says whose clock a time is on, as `Amsterdam time`, for a reader who may be somewhere else. */
function nameClock(startAt: number, useUtc: boolean): string {
  const [region = "", ...places] = Intl.DateTimeFormat().resolvedOptions().timeZone.split("/");
  const city = places.at(-1)?.replaceAll("_", " ");
  if (!useUtc && region !== "Etc" && city !== undefined) return `${city} time`;
  return formatLocalGmtOffset(toDateKey(startAt, useUtc), useUtc);
}

/** The time a question asks for, with its day when that is not the day of the meeting by now. */
export function nameAskedTime(ask: MeetingAsk, meeting: RsvpHorizonView, useUtc: boolean): string {
  const time = formatClock(ask.startAt, useUtc);
  if (toDateKey(ask.startAt, useUtc) === toDateKey(meeting.startAt, useUtc)) return time;
  return `${nameDay(ask.startAt, useUtc)}, ${time}`;
}

/** Names the times that a question to move a meeting is about. */
export function nameTimes(
  { startAt }: RsvpHorizonView,
  hours: { readonly from: number; readonly to: number },
  useUtc: boolean,
): QuestionWords {
  return {
    askedTime: formatHourOfDay(hours.to),
    meetingTime: formatHourOfDay(hours.from),
    day: nameDay(startAt, useUtc),
    clock: nameClock(startAt, useUtc),
  };
}

function writeTimes({ askedTime, meetingTime }: QuestionWords): string {
  return `${askedTime} instead of ${meetingTime}`;
}

/** Writes the question that the person can change before it goes out. */
export function writeQuestion(meeting: RsvpHorizonView, words: QuestionWords): string {
  return `Hi ${nameOrganizer(meeting)}, could we move ${meeting.title} on ${words.day} to ${writeTimes(words)} (${words.clock})? That works better for me.`;
}

/** Puts the new times in a question, but only where they still stand as they were filled in. */
export function rewriteTimes(text: string, from: QuestionWords, to: QuestionWords): string {
  return text.replace(writeTimes(from), () => writeTimes(to));
}

/** The hour on the day of the meeting that a moment falls on. The reverse of `toStartAt`. */
export function toHour(meeting: RsvpHorizonView, fromHour: number, startAt: number): number {
  return fromHour + (startAt - meeting.startAt) / HOUR_MS;
}

/** How long a meeting takes, also past midnight, where the strip of its day ends. */
export function measureMinutes({ startAt, endAt }: RsvpHorizonView): number {
  return Math.round((endAt - startAt) / 60_000);
}

/** Whether a question has not left yet, so it must be taken back before another one is asked. */
export function isAskOpen(ask: MeetingAsk | undefined): boolean {
  const state = ask?.state;
  return state === "waiting" || state === "sending" || state === "held";
}

/** Whether a question is with the organiser or on its way there. */
export function isAskUnderWay({ state }: MeetingAsk): boolean {
  return state === "waiting" || state === "sending" || state === "sent";
}

/** Says what became of a question, and never that it arrived before it did. */
export function describeAsk(
  state: MeetingAsk["state"],
  {
    name,
    time,
    allowSend,
  }: { readonly name: string; readonly time: string; readonly allowSend: boolean },
): string {
  if (state === "sent") return `Asked ${name} for ${time}`;
  if (state === "held" && !allowSend) return `Not sent to ${name}, sending is off`;
  if (state === "failed" || state === "held") return `Your question to ${name} was not sent`;
  if (state === "uncertain") return `Your question to ${name} may not have arrived`;
  return `Asking ${name} for ${time}`;
}

/** The first event a meeting would run into at another time of the day. */
export function findClashAt(meeting: RsvpHorizonView, startHour: number): RsvpHorizonView["clash"] {
  const endHour = startHour + measureMinutes(meeting) / 60;
  const endOf = (block: LaneBlock) => block.startHour + block.durationMinutes / 60;
  const [other] = meeting.laneBlocks
    .filter((block) => !block.isTarget && block.startHour < endHour && endOf(block) > startHour)
    .toSorted((a, b) => a.startHour - b.startHour);
  if (other === undefined) return undefined;
  const sharedHours = Math.min(endHour, endOf(other)) - Math.max(startHour, other.startHour);
  const { title, accountId, calendarId, owningAccounts } = other;
  return {
    title,
    accountId,
    calendarId,
    owningAccounts,
    startHour: other.startHour,
    minutes: Math.round(sharedHours * 60),
  };
}
