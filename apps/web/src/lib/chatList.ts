import { timeOnDay } from "@airdust/shared/inboxTime";

import { isPutAway } from "./inboxItems.ts";
import type { InboxItem } from "./workspaceTypes.ts";

const DAY_MS = 86_400_000;
const KINDS_DATED_BY_ARRIVAL: ReadonlySet<string> = new Set(["mail", "channel", "agent"]);

/** Whether a row stands below what is new, where only chats are. */
export function isSettledChat(item: InboxItem): boolean {
  return item.kind === "channel" && isPutAway(item);
}

/**
 * The time beside something new: the clock until yesterday, then the day of the week, then the
 * date. The name of its day, such as "Thu 8 Jan", says which one it is.
 */
function readTimeInNew(item: InboxItem, startOfTodayMs: number): string {
  const [weekday = "", day, month, ...year] = item.group.split(" ");
  if (!KINDS_DATED_BY_ARRIVAL.has(item.kind) || month === undefined) return item.time;
  const isThisWeek = item.arrivedAt >= startOfTodayMs - 6 * DAY_MS;
  return isThisWeek ? weekday : [day, month, ...year].join(" ");
}

/** Everything that is not settled, under "New" and "Reminders", and the settled chats below it. */
export function arrangeChats(
  open: ReadonlyArray<InboxItem>,
  settled: ReadonlyArray<InboxItem>,
  clock: { readonly nowMs: number; readonly useUtc: boolean },
): ReadonlyArray<InboxItem> {
  const startOfTodayMs = timeOnDay(clock.nowMs, {}, clock.useUtc);
  const placed = open.map((item) => ({
    ...item,
    group: item.kind === "reminder" ? "Reminders" : "New",
    time: readTimeInNew(item, startOfTodayMs),
  }));
  return [...placed, ...settled];
}
