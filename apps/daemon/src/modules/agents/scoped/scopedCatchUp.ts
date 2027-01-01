// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type { InboxItemView } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { getMailReader } from "../../appModules.ts";
import { startOfDay } from "../../calendar/store/calendarDaySlices.ts";
import { readRepeatedChats } from "../../chat/store/list/repeatedChats.ts";
import {
  createEntryNaming,
  leaveOutOlderCopies,
  readSettledCopies,
} from "../../chat/store/list/settledCopies.ts";
import {
  findWaitReason,
  readOpenInboxRows,
  type WaitReason,
} from "../../chat/store/list/whoWaits.ts";
import { type PlacedInboxItem, readInboxRows } from "../../inbox/store/InboxQueries.ts";
import type { MailCopies } from "../../mailThreads.ts";
import { leaveOutCopies } from "./scopedChats.ts";
import { describeMeeting, listScopedEvents } from "./ScopedEvents.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import { excerpt } from "./scopedPages.ts";
import { describeReminderState } from "./scopedReminders.ts";

/** An invitation always waits for an answer, and a draft is the person's own. */
const NOT_COME_IN: ReadonlySet<string> = new Set(["calendar", "agent"]);
const STEP = 5;
/** For how many entries copies in other accounts are looked up at a time. */
const LOOKUP_STEP = 50;

/** Describes an entry of the inbox for an assistant. */
export function describeInboxItem(db: DatabaseSync, item: InboxItemView): Record<string, unknown> {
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
    ...(item.kind === "reminder" ? describeReminderState(db, item.id) : {}),
  };
}

/** Since when to sum up, and how much of everything to give at most. */
export interface CatchUpRequest {
  readonly sinceMs: number;
  readonly nowMs: number;
  readonly limit: number;
  /** Only counts what came in and was dealt with since. */
  readonly leaveOutDone?: boolean;
}

/** What a person has to know to go on, with ids that `read` accepts. */
export interface CatchUp {
  readonly since: string;
  /** Who waits for an answer, however long ago they wrote. `isNew` is since the given time. */
  readonly waitingForAnswer: ReadonlyArray<Record<string, unknown>>;
  readonly hasMoreWaiting: boolean;
  readonly otherNew: ReadonlyArray<Record<string, unknown>>;
  readonly hasMoreNew: boolean;
  readonly doneCount?: number | undefined;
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
  let copies: MailCopies | undefined;
  const findReason = (row: PlacedInboxItem): ReadonlyArray<WaitingItem> => {
    const known = facts.get(row.id);
    const why = known && findWaitReason(store, known, { nowMs, copies });
    return why === undefined ? [] : [{ ...row, why, answeredBy: known?.answeredBy ?? [] }];
  };
  const waiting: Array<WaitingItem> = [];
  for (let start = 0; start < rows.length; start += STEP) {
    const step = rows.slice(start, start + STEP);
    const isEnough = waiting.length > limit && !step.some(({ cameAt }) => cameAt > sinceMs);
    if (isEnough) break;
    if (start % LOOKUP_STEP === 0) {
      const mails = rows
        .slice(start, start + LOOKUP_STEP)
        .flatMap(({ id }) => facts.get(id) ?? [])
        .filter(({ kind }) => kind === "mail");
      copies = getMailReader().threads.readCopies(store.db, mails);
    }
    waiting.push(...getMailReader().threads.shareReads(() => step.flatMap(findReason)));
    await NodeTimersPromises.setImmediate();
  }
  return waiting;
}

/**
 * Tells which message an entry about a chat stands for, as the entry moves on to newer ones. A
 * deleted message can be gone, and then there is only the chat to open.
 */
export function pickMessageId(
  db: DatabaseSync,
  { item, targetId }: PlacedInboxItem,
): string | undefined {
  if (item.kind !== "channel") return undefined;
  return sqlGet<{ readonly id: string }>(db, `SELECT id FROM items WHERE id = ?`, targetId)?.id;
}

/** Lists what came in since a moment, also what was dealt with or put off since. */
function listCameIn(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { sinceMs, nowMs }: CatchUpRequest,
): ReadonlyArray<PlacedInboxItem> {
  const cameIn = readInboxRows(db, {
    accountIds,
    skipHiddenChats: true,
    includeSettled: true,
    arrivedAfterMs: sinceMs,
  })
    .filter(
      ({ item: { kind, triageState, arrivedAt } }) =>
        !NOT_COME_IN.has(kind) && triageState !== "deleted" && arrivedAt <= nowMs,
    )
    .toSorted((a, b) => b.item.arrivedAt - a.item.arrivedAt);
  const newest = leaveOutOlderCopies(cameIn, readRepeatedChats(db), ({ item }) => item);
  return leaveOutCopies(db, newest, ({ item }) => item.channelId);
}

/** Sums up what came in since a moment, who waits for an answer and what is on today. */
export async function catchUpScoped(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  request: CatchUpRequest,
): Promise<CatchUp> {
  const { sinceMs, nowMs, limit, leaveOutDone = false } = request;
  const { db } = store;
  const repeatedChats = readRepeatedChats(db);
  const nameEntry = createEntryNaming(repeatedChats);
  const settledCopies = readSettledCopies(db, repeatedChats);
  const readDoneState = (item: InboxItemView) => {
    if (item.triageState !== "open") return item.triageState;
    return settledCopies.get(nameEntry(item));
  };
  const open = readInboxRows(db, { accountIds, skipHiddenChats: true }).filter(
    ({ item }) => !settledCopies.has(nameEntry(item)),
  );
  const newest = leaveOutOlderCopies(open, repeatedChats, ({ item }) => item);
  const rows = leaveOutCopies(db, newest, ({ item }) => item.channelId);
  const waiting = await findWaiting(store, rows, request);
  const waitingNames = new Set(waiting.map(({ item }) => nameEntry(item)));
  const cameIn = listCameIn(db, accountIds, request).filter(
    ({ item }) => !waitingNames.has(nameEntry(item)),
  );
  const otherNew = leaveOutDone
    ? cameIn.filter(({ item }) => readDoneState(item) === undefined)
    : cameIn;
  const range = { fromMs: startOfDay(nowMs, false), toMs: startOfDay(nowMs, false, 1) };
  const today = listScopedEvents(db, accountIds, { range, page: { offset: 0, limit } });
  return {
    since: formatLocalIso(sinceMs),
    waitingForAnswer: waiting.slice(0, limit).map(({ why, answeredBy, ...row }) => ({
      ...describeInboxItem(db, row.item),
      messageId: pickMessageId(db, row),
      why,
      alreadyAnsweredBy: answeredBy.length > 0 ? answeredBy : undefined,
      isNew: row.item.arrivedAt > sinceMs || undefined,
    })),
    hasMoreWaiting: waiting.length > limit,
    otherNew: otherNew.slice(0, limit).map((row) => ({
      ...describeInboxItem(db, row.item),
      messageId: pickMessageId(db, row),
      state: readDoneState(row.item),
    })),
    hasMoreNew: otherNew.length > limit,
    doneCount: leaveOutDone ? cameIn.length - otherNew.length : undefined,
    today: today.events.map(describeMeeting),
    hasMoreToday: today.hasMoreEvents,
  };
}
