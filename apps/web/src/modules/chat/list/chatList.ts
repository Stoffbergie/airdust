import { formatDayLabel, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { isPutAway } from "../../inbox/inboxItems.ts";

const DAY_MS = 86_400_000;
const KINDS_DATED_BY_ARRIVAL: ReadonlySet<string> = new Set(["mail", "channel", "agent"]);

/** Whether a row stands below what is new, where only chats are. */
export function isSettledChat(item: InboxItem): boolean {
  return item.kind === "channel" && isPutAway(item);
}

/** Which days the list counts from, and in which time zone. */
interface ListClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

/**
 * The time beside something new: the clock until yesterday, then the day of the week, then the
 * date. It is about when the thing came in, also when it was snoozed and came back later.
 */
function readTimeInNew(item: InboxItem, { nowMs, useUtc }: ListClock): string {
  if (!KINDS_DATED_BY_ARRIVAL.has(item.kind)) return item.time;
  if (item.arrivedAt === 0) return "";
  const label = formatDayLabel(item.arrivedAt, nowMs, useUtc);
  const [weekday = "", day, month, ...year] = label.split(" ");
  if (month === undefined) return item.time;
  const isThisWeek = item.arrivedAt >= timeOnDay(nowMs, {}, useUtc) - 6 * DAY_MS;
  return isThisWeek ? weekday : [day, month, ...year].join(" ");
}

/** Everything that is not settled, under "New" and "Reminders", and the settled chats below it. */
export function arrangeChats(
  open: ReadonlyArray<InboxItem>,
  settled: ReadonlyArray<InboxItem>,
  clock: ListClock,
): ReadonlyArray<InboxItem> {
  const placed = open.map((item) => ({
    ...item,
    group: item.kind === "reminder" ? "Reminders" : "New",
    time: readTimeInNew(item, clock),
  }));
  return [...placed, ...settled];
}
