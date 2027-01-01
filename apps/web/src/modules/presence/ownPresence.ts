import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  OutOfOffice,
  OwnPresenceAccount,
  OwnPresenceView,
  OwnStatus,
} from "@airdust/contracts";

import { type DayTime, formatMinutes, toDayTime, toInstant } from "../../ui/behaviour/dayTime.ts";
import type { Clock } from "../../ui/behaviour/useClock.ts";
import { showFailure } from "../../window/notices.ts";
import {
  addDays,
  formatDayInSentence,
  parseDateKey,
  toDateKey,
} from "../calendar/times/calendarDates.ts";

const MINUTE_MS = 60_000;

export const DURATIONS = [
  { id: "30m", name: "30 min" },
  { id: "1h", name: "1 hour" },
  { id: "2h", name: "2 hours" },
  { id: "today", name: "Today" },
  { id: "week", name: "This week" },
  { id: "open", name: "Until I clear it" },
  { id: "pick", name: "Pick a time" },
] as const;
export type DurationId = (typeof DURATIONS)[number]["id"];

/** Statuses that are one click away. */
export const READY_STATUSES: ReadonlyArray<{
  readonly emoji: string;
  readonly text: string;
  readonly duration: Exclude<DurationId, "pick">;
}> = [
  { emoji: "🥪", text: "Out for lunch", duration: "1h" },
  { emoji: "🚗", text: "On the road", duration: "1h" },
  { emoji: "🎧", text: "Focusing", duration: "2h" },
  { emoji: "🤒", text: "Off sick", duration: "today" },
];

export function nameDuration(id: DurationId): string {
  return DURATIONS.find((duration) => duration.id === id)?.name ?? "";
}

/** When a status that starts now ends, or nothing when it stays. A week ends on Sunday. */
export function findStatusEnd(id: Exclude<DurationId, "pick">, clock: Clock): number | undefined {
  const today = toDateKey(clock.nowMs, clock.useUtc);
  const startOf = (dateKey: string) => toInstant({ dateKey, minutes: 0 }, clock);
  switch (id) {
    case "30m":
      return clock.nowMs + 30 * MINUTE_MS;
    case "1h":
      return clock.nowMs + 60 * MINUTE_MS;
    case "2h":
      return clock.nowMs + 120 * MINUTE_MS;
    case "today":
      return startOf(addDays(today, 1));
    case "week":
      return startOf(addDays(today, 7 - ((parseDateKey(today).weekday + 6) % 7)));
    case "open":
      return undefined;
  }
}

function describeMoment({ dateKey, minutes }: DayTime, today: string): string {
  if (dateKey === today) return formatMinutes(minutes);
  const isEndOfDay = minutes === 0;
  const lastDay = isEndOfDay ? addDays(dateKey, -1) : dateKey;
  const day = lastDay === today ? "tonight" : formatDayInSentence(lastDay, today);
  return isEndOfDay ? day : `${day} ${formatMinutes(minutes)}`;
}

/** Names an end as `15:10`, `tonight` or `Friday 15:10`. */
export function describeEnd(endMs: number, clock: Clock): string {
  return describeMoment(toDayTime(endMs, clock.useUtc), toDateKey(clock.nowMs, clock.useUtc));
}

/** Names the start of a day as `11 January`. */
export function describeDate(ms: number, clock: Clock): string {
  const { day, monthName } = parseDateKey(toDateKey(ms, clock.useUtc));
  return `${String(day)} ${monthName}`;
}

/** Slack has no busy dot, so there an emoji says it. */
function describeMeeting({ source, busyUntilMs }: OwnPresenceAccount, clock: Clock): string {
  if (busyUntilMs === undefined) return "Busy";
  const words = `In a meeting until ${describeEnd(busyUntilMs, clock)}`;
  return source === "slack" ? `📅 ${words}` : words;
}

/** The dot others see. In Slack someone is only there or not. */
export function findDot({
  source,
  shows,
  isWaiting,
  isThere,
}: OwnPresenceAccount): OwnPresenceAccount["shows"] {
  if (isWaiting || !isThere) return "offline";
  return source === "slack" ? "online" : shows;
}

/** What others see on one account, in a few words. */
export function describeShown(
  account: OwnPresenceAccount,
  view: OwnPresenceView,
  clock: Clock,
): string {
  if (account.isWaiting) return "Not told yet";
  switch (account.shows) {
    case "online":
      return "Online";
    case "offline":
      return "Offline";
    case "outOfOffice":
      return account.source === "slack" ? "🌴 Out of office" : "Out of office";
    case "status":
      return `${view.status?.emoji ?? ""} ${view.status?.text ?? ""}`.trim();
    case "busy":
      return describeMeeting(account, clock);
  }
}

async function tell(method: string, params: Record<string, unknown> = {}): Promise<boolean> {
  try {
    await callDaemonRpc(method, params);
    return true;
  } catch (err) {
    showFailure(err, "Your status could not be changed");
    return false;
  }
}

export const setOwnStatus = (status: OwnStatus) => tell("ownPresence.setStatus", { ...status });
export const clearOwnStatus = () => tell("ownPresence.clearStatus");
export const setOutOfOffice = (away: OutOfOffice) =>
  tell("ownPresence.setOutOfOffice", { ...away });
export const clearOutOfOffice = () => tell("ownPresence.clearOutOfOffice");
