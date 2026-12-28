// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type { InboxItemView } from "@airdust/contracts";

import { shareEnvelopeIndex } from "../adapters/mail/sharedEnvelopeIndex.ts";
import { startOfDay } from "./calendarDaySlices.ts";
import { type PlacedInboxItem, readInboxRows } from "./InboxQueries.ts";
import { leaveOutCopies } from "./scopedChats.ts";
import { listScopedEvents } from "./ScopedEvents.ts";
import { formatLocalIso, type ScopedItem } from "./ScopedItem.ts";
import { excerpt } from "./scopedPages.ts";
import type { StoreDb } from "./StoreDb.ts";
import { doesSomebodyWait, readOpenInboxRows } from "./whoWaits.ts";

/** An invitation always waits for an answer, and a draft is the person's own. */
const NOT_COME_IN: ReadonlySet<string> = new Set(["calendar", "agent"]);
const STEP = 5;
const DETAILS_OF_A_MEETING = ["notes", "attendees", "link", "calendar"];

/** Describes an entry of the inbox for an assistant. */
export function describeInboxItem(item: InboxItemView): Record<string, unknown> {
  const isInvite = item.kind === "calendar";
  return {
    id: item.id,
    kind: item.kind,
    accountId: item.accountId,
    from: isInvite ? item.title : item.sender,
    fromEmail: item.senderEmail,
    title: isInvite ? item.sender : item.title,
    snippet: excerpt(item.snippet),
    at: formatLocalIso(item.arrivedAt),
    unread: item.unread,
    flagged: item.flagged,
  };
}

/** Since when to sum up, and how much of everything to give at most. */
export interface CatchUpRequest {
  readonly sinceMs: number;
  readonly nowMs: number;
  readonly limit: number;
}

/** What a person has to know to go on, with ids that `read` accepts. */
export interface CatchUp {
  readonly since: string;
  /** Who waits for an answer, however long ago they wrote. `isNew` is since the given time. */
  readonly waitingForAnswer: ReadonlyArray<Record<string, unknown>>;
  readonly hasMoreWaiting: boolean;
  readonly otherNew: ReadonlyArray<Record<string, unknown>>;
  readonly hasMoreNew: boolean;
  readonly today: ReadonlyArray<Record<string, unknown>>;
  readonly hasMoreToday: boolean;
}

function describeMeeting(event: ScopedItem): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(event).filter(([detail]) => !DETAILS_OF_A_MEETING.includes(detail)),
  );
}

/**
 * Finds the ones of these that wait for an answer, the newest first and in short steps. Looks at
 * everything since a moment, and further back until there are more than `limit`.
 */
async function findWaiting(
  store: StoreDb,
  rows: ReadonlyArray<PlacedInboxItem>,
  { sinceMs, nowMs, limit }: CatchUpRequest,
): Promise<ReadonlyArray<PlacedInboxItem>> {
  const facts = readOpenInboxRows(
    store.db,
    rows.map(({ id }) => id),
  );
  const isWaiting = ({ id }: PlacedInboxItem) => {
    const known = facts.get(id);
    return known !== undefined && doesSomebodyWait(store, known, nowMs);
  };
  const waiting: Array<PlacedInboxItem> = [];
  for (let start = 0; start < rows.length; start += STEP) {
    const step = rows.slice(start, start + STEP);
    const isEnough = waiting.length > limit && !step.some(({ cameAt }) => cameAt > sinceMs);
    if (isEnough) break;
    waiting.push(...shareEnvelopeIndex(() => step.filter(isWaiting)));
    await NodeTimersPromises.setImmediate();
  }
  return waiting;
}

/** Lists what came in since a moment, also what was dealt with or put off since. */
function listCameIn(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { sinceMs, nowMs }: CatchUpRequest,
): ReadonlyArray<InboxItemView> {
  const cameIn = readInboxRows(db, {
    accountIds,
    skipHiddenChats: true,
    includeSettled: true,
    arrivedAfterMs: sinceMs,
  })
    .map(({ item }) => item)
    .filter(
      ({ kind, triageState, arrivedAt }) =>
        !NOT_COME_IN.has(kind) && triageState !== "deleted" && arrivedAt <= nowMs,
    )
    .toSorted((a, b) => b.arrivedAt - a.arrivedAt);
  return leaveOutCopies(db, cameIn, ({ channelId }) => channelId);
}

/** Sums up what came in since a moment, who waits for an answer and what is on today. */
export async function catchUpScoped(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  request: CatchUpRequest,
): Promise<CatchUp> {
  const { sinceMs, nowMs, limit } = request;
  const { db } = store;
  const open = readInboxRows(db, { accountIds, skipHiddenChats: true });
  const rows = leaveOutCopies(db, open, ({ item }) => item.channelId);
  const waiting = await findWaiting(store, rows, request);
  const waitingIds = new Set(waiting.map(({ id }) => id));
  const otherNew = listCameIn(db, accountIds, request).filter(({ id }) => !waitingIds.has(id));
  const range = { fromMs: startOfDay(nowMs, false), toMs: startOfDay(nowMs, false, 1) };
  const today = listScopedEvents(db, accountIds, { range, page: { offset: 0, limit } });
  return {
    since: formatLocalIso(sinceMs),
    waitingForAnswer: waiting.slice(0, limit).map(({ item }) => ({
      ...describeInboxItem(item),
      isNew: item.arrivedAt > sinceMs || undefined,
    })),
    hasMoreWaiting: waiting.length > limit,
    otherNew: otherNew.slice(0, limit).map((item) => ({
      ...describeInboxItem(item),
      state: item.triageState === "open" ? undefined : item.triageState,
    })),
    hasMoreNew: otherNew.length > limit,
    today: today.events.map(describeMeeting),
    hasMoreToday: today.hasMoreEvents,
  };
}
