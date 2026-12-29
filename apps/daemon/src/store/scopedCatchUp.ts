// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type { InboxItemView } from "@airdust/contracts";

import { shareEnvelopeIndex } from "../adapters/mail/sharedEnvelopeIndex.ts";
import { startOfDay } from "./calendarDaySlices.ts";
import { type PlacedInboxItem, readInboxRows } from "./InboxQueries.ts";
import { sqlAll } from "./queryRows.ts";
import {
  type CopiedItem,
  createCopyNaming,
  readRepeatedChats,
  type RepeatedChats,
} from "./repeatedChats.ts";
import { leaveOutCopies } from "./scopedChats.ts";
import { describeMeeting, listScopedEvents } from "./ScopedEvents.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import { excerpt } from "./scopedPages.ts";
import type { StoreDb } from "./StoreDb.ts";
import { findWaitReason, readOpenInboxRows, type WaitReason } from "./whoWaits.ts";

/** An invitation always waits for an answer, and a draft is the person's own. */
const NOT_COME_IN: ReadonlySet<string> = new Set(["calendar", "agent"]);
const STEP = 5;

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

/** An entry of the inbox somebody waits for an answer to. */
interface WaitingItem extends PlacedInboxItem {
  readonly why: WaitReason;
  readonly answeredBy: ReadonlyArray<string>;
}

/**
 * Finds the ones of these that wait for an answer, the newest first and in short steps. Looks at
 * everything since a moment, and further back until there are more than `limit`.
 */
async function findWaiting(
  store: StoreDb,
  rows: ReadonlyArray<PlacedInboxItem>,
  { sinceMs, nowMs, limit }: CatchUpRequest,
): Promise<ReadonlyArray<WaitingItem>> {
  const facts = readOpenInboxRows(
    store.db,
    rows.map(({ id }) => id),
  );
  const findReason = (row: PlacedInboxItem): ReadonlyArray<WaitingItem> => {
    const known = facts.get(row.id);
    const why = known && findWaitReason(store, known, nowMs);
    return why === undefined ? [] : [{ ...row, why, answeredBy: known?.answeredBy ?? [] }];
  };
  const waiting: Array<WaitingItem> = [];
  for (let start = 0; start < rows.length; start += STEP) {
    const step = rows.slice(start, start + STEP);
    const isEnough = waiting.length > limit && !step.some(({ cameAt }) => cameAt > sinceMs);
    if (isEnough) break;
    waiting.push(...shareEnvelopeIndex(() => step.flatMap(findReason)));
    await NodeTimersPromises.setImmediate();
  }
  return waiting;
}

type NameEntry = (item: CopiedItem & { readonly arrivedAt: number }) => string;

/** Names an entry by its chat and message, as copies of a message came in at the same moment. */
function createEntryNaming(repeatedChats: RepeatedChats): NameEntry {
  const nameCopy = createCopyNaming(repeatedChats);
  return (item) => `${nameCopy(item)} ${String(item.arrivedAt)}`;
}

/** Names the entries that were dealt with under one of the accounts a chat is in. */
function readSettledCopies(
  db: DatabaseSync,
  repeatedChats: RepeatedChats,
  nameEntry: NameEntry,
): ReadonlySet<string> {
  const rows = sqlAll<{
    readonly id: string;
    readonly channelId: string;
    readonly arrivedAt: number;
  }>(
    db,
    `SELECT id, channel_id AS channelId, arrived_at AS arrivedAt FROM inbox_items
     WHERE state <> 'open' AND channel_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify([...repeatedChats].flatMap(([id, twinIds]) => [id, ...twinIds])),
  );
  return new Set(rows.map(nameEntry));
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
  const repeatedChats = readRepeatedChats(db);
  const nameEntry = createEntryNaming(repeatedChats);
  const settledCopies = readSettledCopies(db, repeatedChats, nameEntry);
  const open = readInboxRows(db, { accountIds, skipHiddenChats: true }).filter(
    ({ item }) => !settledCopies.has(nameEntry(item)),
  );
  const rows = leaveOutCopies(db, open, ({ item }) => item.channelId);
  const waiting = await findWaiting(store, rows, request);
  const waitingNames = new Set(waiting.map(({ item }) => nameEntry(item)));
  const otherNew = listCameIn(db, accountIds, request).filter(
    (item) => !waitingNames.has(nameEntry(item)),
  );
  const range = { fromMs: startOfDay(nowMs, false), toMs: startOfDay(nowMs, false, 1) };
  const today = listScopedEvents(db, accountIds, { range, page: { offset: 0, limit } });
  return {
    since: formatLocalIso(sinceMs),
    waitingForAnswer: waiting.slice(0, limit).map(({ item, why, answeredBy }) => ({
      ...describeInboxItem(item),
      why,
      alreadyAnsweredBy: answeredBy.length > 0 ? answeredBy : undefined,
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
