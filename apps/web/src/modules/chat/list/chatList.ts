import { formatDayLabel, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { FLAGGED_GROUP, isPutAway } from "../../inbox/inboxItems.ts";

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

function nameOpenGroup({ kind, flagged }: InboxItem): string {
  if (kind === "reminder") return "Reminders";
  return flagged ? FLAGGED_GROUP : "New";
}

/** A settled item that stays among the flagged ones. It is only bold for what comes in as new. */
function showInFlagged(item: InboxItem, clock: ListClock): InboxItem {
  return {
    ...item,
    group: FLAGGED_GROUP,
    time: readTimeInNew(item, clock),
    hasUnreadInSettled: undefined,
  };
}

/**
 * What is flagged, settled or not, then everything else that is not settled, under "New" and
 * "Reminders", and the settled chats below it.
 */
export function arrangeChats(
  open: ReadonlyArray<InboxItem>,
  settled: ReadonlyArray<InboxItem>,
  clock: ListClock,
): ReadonlyArray<InboxItem> {
  const placed = open.map((item) => ({
    ...item,
    group: nameOpenGroup(item),
    time: readTimeInNew(item, clock),
  }));
  const stillFlagged = settled
    .filter(({ flagged }) => flagged)
    .map((item) => showInFlagged(item, clock));
  const inFlagged = [...placed.filter(({ group }) => group === FLAGGED_GROUP), ...stillFlagged];
  return [
    ...inFlagged.toSorted((a, b) => b.arrivedAt - a.arrivedAt),
    ...placed.filter(({ group }) => group !== FLAGGED_GROUP),
    ...settled.filter(({ flagged }) => !flagged),
  ];
}
