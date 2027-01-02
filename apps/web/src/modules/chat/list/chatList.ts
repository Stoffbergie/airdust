import type { ChatChannelView, DirectMessageView } from "@airdust/contracts";
import { formatDayLabel, timeOnDay } from "@airdust/shared/inbox/inboxTime";
import { type ChatClock, describeSettledTime } from "@airdust/shared/inbox/settledTime";

import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { FLAGGED_GROUP, isPutAway } from "../../inbox/inboxItems.ts";
import { readMarkedItem } from "../../inbox/inboxMarks.ts";

const DAY_MS = 86_400_000;
const KINDS_DATED_BY_ARRIVAL: ReadonlySet<string> = new Set(["mail", "channel", "agent"]);

/** Whether a row stands below what is new, where only chats are. */
export function isSettledChat(item: InboxItem): boolean {
  return item.kind === "channel" && isPutAway(item);
}

/**
 * The time beside something new: the clock until yesterday, then the day of the week, then the
 * date. It is about when the thing came in, also when it was snoozed and came back later.
 */
function readTimeInNew(item: InboxItem, { nowMs, useUtc }: ChatClock): string {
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

/** A settled item that stays among the flagged ones. */
function showInFlagged(item: InboxItem, clock: ChatClock): InboxItem {
  return {
    ...item,
    group: FLAGGED_GROUP,
    time: readTimeInNew(item, clock),
  };
}

/** Puts one chat among the settled ones, where the daemon puts it once it is stored as settled. */
function addSettled(
  settled: ReadonlyArray<InboxItem>,
  item: InboxItem,
  clock: ChatClock,
): Array<InboxItem> {
  const place = settled.findIndex(
    ({ id, arrivedAt }) =>
      arrivedAt < item.arrivedAt || (arrivedAt === item.arrivedAt && id > item.id),
  );
  const added = {
    ...readMarkedItem(item),
    ...describeSettledTime(item.arrivedAt, clock),
    triageState: "settled",
    unread: false,
  } as const;
  return settled.toSpliced(place === -1 ? settled.length : place, 0, added);
}

type ChatWithActivity =
  | Pick<ChatChannelView, "id" | "lastForUser">
  | Pick<DirectMessageView, "id" | "lastMessage">;

/** What decides which chats are on their way to the settled ones, and where they land. */
interface Landing {
  readonly isSettling: (id: string) => boolean;
  readonly chats: ReadonlyArray<ChatWithActivity>;
  readonly clock: ChatClock;
}

/** When something last came in for the user, also what was read elsewhere and not in their row. */
function readLastForUser(chats: ReadonlyArray<ChatWithActivity>): ReadonlyMap<string, number> {
  return new Map(
    chats.map((chat) => {
      const last = "lastMessage" in chat ? chat.lastMessage : chat.lastForUser;
      return [chat.id, last?.atMs ?? 0];
    }),
  );
}

/**
 * Shows the chats that are on their way to the settled ones as if they were there already, so that
 * the list changes once and not again when the daemon answers.
 */
export function landSettled(
  open: ReadonlyArray<InboxItem>,
  settled: ReadonlyArray<InboxItem>,
  { isSettling, chats, clock }: Landing,
): { readonly open: ReadonlyArray<InboxItem>; readonly settled: ReadonlyArray<InboxItem> } {
  const landing = open.filter((item) => item.kind === "channel" && isSettling(item.id));
  if (landing.length === 0) return { open, settled };
  const landingIds = new Set(landing.map(({ id }) => id));
  const lastForUser = readLastForUser(chats);
  let settledToo = settled.filter(({ id }) => !landingIds.has(id));
  for (const item of landing) {
    const arrivedAt = Math.max(item.arrivedAt, lastForUser.get(item.channelId ?? "") ?? 0);
    settledToo = addSettled(settledToo, { ...item, arrivedAt }, clock);
  }
  return { open: open.filter(({ id }) => !landingIds.has(id)), settled: settledToo };
}

/**
 * What is flagged, settled or not, then everything else that is not settled, under "New" and
 * "Reminders", and the settled chats below it.
 */
export function arrangeChats(
  open: ReadonlyArray<InboxItem>,
  settled: ReadonlyArray<InboxItem>,
  clock: ChatClock,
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
    ...inFlagged.toSorted((a, b) => b.arrivedAt - a.arrivedAt || a.id.localeCompare(b.id)),
    ...placed.filter(({ group }) => group !== FLAGGED_GROUP),
    ...settled.filter(({ flagged }) => !flagged),
  ];
}
