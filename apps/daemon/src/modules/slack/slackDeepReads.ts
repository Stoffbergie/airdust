import type { StoreDb } from "../../store/StoreDb.ts";
import { readChatContainerMeta, updateChatContainerMeta } from "../chat/list/chatContainerMeta.ts";
import type { ParsedChatMessage } from "../chat/messages/chatMessage.ts";
import { readKeptFlags } from "../chat/store/messages/keepRange.ts";
import { readSlackTime } from "./slackClock.ts";

const PAGE_SIZE = 50;
const DEEP_PAGE_SIZE = 200;
const DEEP_READ_INTERVAL_MS = 15 * 60_000;

/** How old the stored moment may get. With every chat kept, looking further back costs nothing. */
const SAVE_THREADS_READ_MS = 86_400_000;

/** Time servers move a clock by seconds, which is no reason to look through everything again. */
const SMALL_CLOCK_STEP_MS = 60_000;

/** When no changed thread was left in a channel, for those read since the start. */
const threadsReadSinceStart = new Map<string, number>();

const unreadReplies = new Map<string, number>();
const withNewReplies = new Set<string>();

/** Has a channel read further back once more replies are unread in it, whose thread can be old. */
export function noteUnreadReplies(containerId: string, count: number): void {
  if (count > (unreadReplies.get(containerId) ?? 0)) withNewReplies.add(containerId);
  unreadReplies.set(containerId, count);
}

function isAheadOfClock(atMs: number): boolean {
  return atMs - readSlackTime() > SMALL_CLOCK_STEP_MS;
}

/** Saves the moment for a channel that is trimmed, or a restart fetches the trimmed threads again. */
export function saveThreadsRead(store: StoreDb, containerId: string): void {
  const threadsReadAtMs = threadsReadSinceStart.get(containerId);
  if (threadsReadAtMs === undefined) return;
  updateChatContainerMeta(store, containerId, { threadsReadAtMs });
}

/**
 * Plans how much of a channel to read. Slack only says that a thread somewhere in a channel has a
 * new reply, and that only for threads they follow. So then, after a start, and every now and then,
 * a download looks further back until none is left. When the clock was ahead before, nobody knows
 * since when replies are missing, so all threads count as new.
 */
export function planChannelRead(store: StoreDb, containerId: string, isOlderPage: boolean) {
  const now = Math.floor(readSlackTime());
  const { keepChats } = readKeptFlags(store);
  const { completeToMs, threadsReadAtMs: savedAtMs } = readChatContainerMeta(store, containerId);
  const readSinceStartMs = threadsReadSinceStart.get(containerId);
  const markMs = readSinceStartMs ?? savedAtMs ?? completeToMs ?? now;
  const isClockSetBack = isAheadOfClock(markMs);
  const threadsReadAtMs = isClockSetBack ? 0 : markMs;
  const isDue =
    readSinceStartMs === undefined ||
    withNewReplies.has(containerId) ||
    now - threadsReadAtMs >= DEEP_READ_INTERVAL_MS;
  const unreadAtStart = unreadReplies.get(containerId);
  const forgetNewReplies = () => {
    if (unreadReplies.get(containerId) === unreadAtStart) withNewReplies.delete(containerId);
  };
  const isDeep = isDue && !isOlderPage && completeToMs !== undefined;
  const newRepliesFromMs = Math.max(0, threadsReadAtMs - DEEP_READ_INTERVAL_MS);
  return {
    keepChats,
    pageSize: isDeep ? DEEP_PAGE_SIZE : PAGE_SIZE,
    shouldKeepRoot: (root: ParsedChatMessage, index: number) =>
      keepChats || isOlderPage || index < PAGE_SIZE || (root.latestReplyMs ?? 0) > newRepliesFromMs,
    mayHaveNewReplies: (root: ParsedChatMessage, index: number) =>
      index < PAGE_SIZE || (root.latestReplyMs ?? 0) > newRepliesFromMs,
    noteThreadsRead: (isCaughtUp: boolean) => {
      const isAllRead = isDeep && isCaughtUp;
      if (isAllRead) forgetNewReplies();
      const next = isAllRead ? now : threadsReadAtMs;
      if (isOlderPage || isAheadOfClock(next)) return;
      if (isCaughtUp || isClockSetBack) threadsReadSinceStart.set(containerId, next);
      const savedAgoMs = next - (savedAtMs ?? 0);
      const isSavedLately = savedAgoMs >= 0 && savedAgoMs < SAVE_THREADS_READ_MS;
      if (readKeptFlags(store).keepChats && isSavedLately) return;
      updateChatContainerMeta(store, containerId, { threadsReadAtMs: next });
    },
  };
}
