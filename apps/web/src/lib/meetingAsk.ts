import { formatDayLabel } from "@airdust/shared/inboxTime";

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

/** The moment that an hour of the day stands for, on the day of the meeting. */
export function toStartAt(meeting: RsvpHorizonView, fromHour: number, hour: number): number {
  return meeting.startAt + Math.round((hour - fromHour) * HOUR_MS);
}

/** Writes the question that the person can change before it goes out. */
export function writeQuestion(
  meeting: RsvpHorizonView,
  hours: { readonly from: number; readonly to: number },
  useUtc: boolean,
): string {
  const { startAt, title } = meeting;
  const day = formatDayLabel(startAt, startAt - 3 * DAY_MS, useUtc);
  const time = `${formatHourOfDay(hours.to)} instead of ${formatHourOfDay(hours.from)}`;
  return `Hi ${nameOrganizer(meeting)}, could we move ${title} on ${day} to ${time}? That works better for me.`;
}

/** Whether a question is with the organiser or on its way there. */
export function isAskUnderWay({ state }: MeetingAsk): boolean {
  return state === "waiting" || state === "sending" || state === "sent";
}

/** Says what became of a question, and never that it arrived before it did. */
export function describeAsk(state: MeetingAsk["state"], name: string, time: string): string {
  if (state === "sent") return `Asked ${name} for ${time}`;
  if (state === "held") return `Not sent to ${name}, sending is off`;
  if (state === "failed") return `Your question to ${name} was not sent`;
  if (state === "uncertain") return `Your question to ${name} may not have arrived`;
  return `Asking ${name} for ${time}`;
}

/** The first event a meeting would run into at another time of the day. */
export function findClashAt(
  meeting: RsvpHorizonView,
  startHour: number,
  durationMinutes: number,
): RsvpHorizonView["clash"] {
  const endHour = startHour + durationMinutes / 60;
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
