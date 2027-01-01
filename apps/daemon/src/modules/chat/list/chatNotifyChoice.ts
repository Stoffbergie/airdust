import type { ChatNotifyView } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { timeOnDay } from "@airdust/shared/inbox/inboxTime";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  type ChatNotifyChoice,
  hasChosenReach,
  readChosenReach,
  readDefaultNotifyReach,
} from "../store/list/chatNotify.ts";
import { listChatCopies } from "../store/list/repeatedChats.ts";
import type { ChatClock } from "../store/messages/chatTimeLabels.ts";
import { readChatContainerMeta, updateChatContainerMeta } from "./chatContainerMeta.ts";

const HOUR_MS = 60 * 60_000;
const MORNING_HOUR = 9;

function endOfQuiet(quietFor: "hour" | "tomorrow", { nowMs, useUtc }: ChatClock): number {
  if (quietFor === "hour") return nowMs + HOUR_MS;
  return timeOnDay(nowMs, { dayOffset: 1, hour: MORNING_HOUR }, useUtc);
}

function previousRule(
  known: ChatNotifyChoice | undefined,
  newestMs: number | null,
  defaultReach: ChatNotifyChoice["reach"],
): ChatNotifyChoice["before"] {
  if (known === undefined) return undefined;
  if ((newestMs ?? 0) <= (known.chosenMs ?? 0)) {
    return known.before ?? { reach: defaultReach, fromMs: 0, isReachChosen: false };
  }
  return { reach: known.reach, fromMs: known.fromMs, isReachChosen: hasChosenReach(known) };
}

function isSameActiveMute(
  known: ChatNotifyChoice | undefined,
  { reach, quietFor }: ChatNotifyView,
  nowMs: number,
): boolean {
  if (known === undefined || reach !== "nothing") return false;
  if (quietFor === undefined || quietFor === "always") {
    return known.reach === "nothing" && known.quietFor === undefined;
  }
  return known.quietFor === quietFor && known.fromMs > nowMs;
}

function buildChoice(
  store: StoreDb,
  containerId: string,
  view: ChatNotifyView,
  clock: ChatClock,
): ChatNotifyChoice {
  const { reach, quietFor } = view;
  const conversation = sqlGet<{ readonly newest_ms: number | null }>(
    store.db,
    `SELECT (SELECT MAX(created_at) FROM items WHERE container_id = c.id) AS newest_ms
     FROM containers c WHERE id = ?`,
    containerId,
  );
  if (conversation === undefined) throw new KnownFailure("This conversation is no longer there.");
  const { notify } = readChatContainerMeta(store, containerId);
  const defaultReach = readDefaultNotifyReach(store.db, containerId);
  const known = notify && { ...notify, reach: readChosenReach(notify, defaultReach) };
  if (isSameActiveMute(known, view, clock.nowMs) && known !== undefined) return known;
  const chosenMs = conversation.newest_ms ?? clock.nowMs;
  const before = previousRule(known, conversation.newest_ms, defaultReach);
  if (reach !== "nothing" || quietFor === undefined || quietFor === "always") {
    return { reach, fromMs: chosenMs, chosenMs, before };
  }
  const isReachKept = known !== undefined && known.reach !== "nothing";
  const reachAfter = isReachKept ? known.reach : defaultReach;
  const isReachChosen = isReachKept && hasChosenReach(known);
  const fromMs = endOfQuiet(quietFor, clock);
  return { reach: reachAfter, quietFor, isReachChosen, fromMs, chosenMs, before };
}

/**
 * Remembers what the person wants to see of a conversation in the inbox, for every account that has
 * it. Counts from now on: what is already stored neither comes into the inbox nor leaves it, and
 * what arrives during a quiet time does not follow when that ends.
 */
export function chooseChatNotify(
  store: StoreDb,
  containerId: string,
  view: ChatNotifyView,
  clock: ChatClock,
): void {
  for (const copyId of listChatCopies(store.db, containerId)) {
    updateChatContainerMeta(store, copyId, { notify: buildChoice(store, copyId, view, clock) });
  }
  store.bumpRevision();
}
