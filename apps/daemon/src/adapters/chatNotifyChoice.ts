import type { ChatNotifyView } from "@airdust/contracts";
import { timeOnDay } from "@airdust/shared/inboxTime";

import { type ChatNotifyChoice, defaultNotifyReach } from "../store/chatNotify.ts";
import type { ChatClock } from "../store/chatTimeLabels.ts";
import { sqlGet } from "../store/queryRows.ts";
import { listChatCopies } from "../store/repeatedChats.ts";
import type { StoreDb } from "../store/StoreDb.ts";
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
): ChatNotifyChoice["before"] {
  if (known === undefined) return undefined;
  if ((newestMs ?? 0) <= (known.chosenMs ?? 0)) return known.before;
  return { reach: known.reach, fromMs: known.fromMs };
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
  const conversation = sqlGet<{
    readonly kind: "channel" | "dm";
    readonly newest_ms: number | null;
  }>(
    store.db,
    `SELECT kind, (SELECT MAX(created_at) FROM items WHERE container_id = c.id) AS newest_ms
     FROM containers c WHERE id = ?`,
    containerId,
  );
  if (conversation === undefined) throw new Error("This conversation is no longer there.");
  const { notify: known, providerMuted } = readChatContainerMeta(store, containerId);
  if (isSameActiveMute(known, view, clock.nowMs) && known !== undefined) return known;
  const chosenMs = conversation.newest_ms ?? clock.nowMs;
  const before = previousRule(known, conversation.newest_ms);
  if (reach !== "nothing" || quietFor === undefined || quietFor === "always") {
    return { reach, fromMs: chosenMs, chosenMs, before };
  }
  const isReachKept = known !== undefined && known.reach !== "nothing";
  const reachAfter = isReachKept
    ? known.reach
    : defaultNotifyReach(conversation.kind, providerMuted === true);
  return { reach: reachAfter, quietFor, fromMs: endOfQuiet(quietFor, clock), chosenMs, before };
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
