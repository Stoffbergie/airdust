// @effect-diagnostics nodeBuiltinImport:off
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

const MAX_MEETINGS = 50;
/** To tell whether somebody waits, a mail is read. The newest say enough. */
const MAX_LOOKED_AT = 200;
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

/** What a person has to know to go on, with ids that `read` accepts. */
export interface CatchUp {
  readonly since: string;
  /** Who waits for an answer, however long ago they wrote. `isNew` is since the given time. */
  readonly waitingForAnswer: ReadonlyArray<Record<string, unknown>>;
  readonly hasMoreWaiting: boolean;
  readonly otherNew: ReadonlyArray<Record<string, unknown>>;
  readonly hasMoreNew: boolean;
  readonly today: ReadonlyArray<Record<string, unknown>>;
}

function describeMeeting(event: ScopedItem): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(event).filter(([detail]) => !DETAILS_OF_A_MEETING.includes(detail)),
  );
}

/** Finds the newest of these that wait for an answer, in short steps, and stops at `limit`. */
async function findWaiting(
  store: StoreDb,
  rows: ReadonlyArray<PlacedInboxItem>,
  { limit, nowMs }: { readonly limit: number; readonly nowMs: number },
): Promise<ReadonlyArray<PlacedInboxItem>> {
  const facts = readOpenInboxRows(
    store.db,
    rows.map(({ id }) => id),
  );
  const isWaiting = ({ id }: PlacedInboxItem) => {
    const known = facts.get(id);
    return known !== undefined && doesSomebodyWait(store, known, nowMs);
  };
  const lookedAt = rows.slice(0, MAX_LOOKED_AT);
  const waiting: Array<PlacedInboxItem> = [];
  for (let start = 0; start < lookedAt.length && waiting.length < limit; start += STEP) {
    const step = lookedAt.slice(start, start + STEP);
    waiting.push(...shareEnvelopeIndex(() => step.filter(isWaiting)));
    await NodeTimersPromises.setImmediate();
  }
  return waiting.slice(0, limit);
}

/** Sums up what came in since a moment, who waits for an answer and what is on today. */
export async function catchUpScoped(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  request: { readonly sinceMs: number; readonly nowMs: number; readonly limit: number },
): Promise<CatchUp> {
  const { sinceMs, nowMs, limit } = request;
  const { db } = store;
  const open = readInboxRows(db, { accountIds, skipHiddenChats: true });
  const rows = leaveOutCopies(db, open, ({ item }) => item.channelId);
  const waiting = await findWaiting(store, rows, { limit: limit + 1, nowMs });
  const shownWaiting = waiting.slice(0, limit);
  const isNew = ({ item, cameAt }: PlacedInboxItem) => item.kind !== "calendar" && cameAt > sinceMs;
  const otherNew = rows.filter(
    (row) => isNew(row) && row.item.kind !== "agent" && !waiting.includes(row),
  );
  const range = { fromMs: startOfDay(nowMs, false), toMs: startOfDay(nowMs, false, 1) };
  const { events } = listScopedEvents(db, accountIds, {
    range,
    page: { offset: 0, limit: MAX_MEETINGS },
  });
  return {
    since: formatLocalIso(sinceMs),
    waitingForAnswer: shownWaiting.map((row) => ({
      ...describeInboxItem(row.item),
      isNew: isNew(row) || undefined,
    })),
    hasMoreWaiting: waiting.length > limit,
    otherNew: otherNew.slice(0, limit).map(({ item }) => describeInboxItem(item)),
    hasMoreNew: otherNew.length > limit,
    today: events.map(describeMeeting),
  };
}
