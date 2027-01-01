import type { DatabaseSync } from "node:sqlite";

import type { InboxItemView } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { readRepeatedChats } from "../../chat/store/list/repeatedChats.ts";
import {
  createEntryNaming,
  leaveOutOlderCopies,
  readSettledCopies,
} from "../../chat/store/list/settledCopies.ts";
import { DELETED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { readInboxRows } from "../../inbox/store/InboxQueries.ts";
import { resolveDueTime } from "../../reminders/store/reminderDue.ts";
import { catchUpScoped, describeInboxItem, pickMessageId } from "./scopedCatchUp.ts";
import { leaveOutCopies } from "./scopedChats.ts";
import { filterAccounts, formatLocalIso } from "./ScopedItem.ts";
import { listOwed, type OwedRequest } from "./scopedOwed.ts";
import { describeReminderState } from "./scopedReminders.ts";
import type { SearchRequest } from "./scopedSearch.ts";

/** What something can be asked for by, besides its words. */
export const STATES = [
  "inbox",
  "unread",
  "waiting",
  "owed",
  "flagged",
  "snoozed",
  "settled",
  "archived",
  "open",
  "done",
  "mentioned",
] as const;

/**
 * `owed` is what others have not answered, `open` and `done` are reminders, `mentioned` is where
 * the person is named, others are inbox.
 */
export type EntryState = (typeof STATES)[number];

const EVERYONE = 100_000;

type InboxState = Exclude<EntryState, "waiting" | "owed" | "open" | "done" | "mentioned">;

/** Which rows of the inbox to read for a state. */
function pickRows(state: InboxState): Parameters<typeof readInboxRows>[1] {
  if (state === "inbox" || state === "unread") return { state: "open" };
  if (state === "flagged") return { includeSettled: true, isFlagged: true };
  return { state };
}

function isWanted({ kind, triageState, unread }: InboxItemView, state: InboxState): boolean {
  if (state === "unread") return unread && kind !== "agent";
  return triageState !== "deleted";
}

/** Lists entries of the inbox in one state, and a chat of two accounts once. */
function listInboxInState(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  state: InboxState,
): ReadonlyArray<Record<string, unknown>> {
  const repeatedChats = readRepeatedChats(db);
  const nameEntry = createEntryNaming(repeatedChats);
  const settledCopies = readSettledCopies(db, repeatedChats);
  const isOpen = state === "inbox" || state === "unread";
  const rows = readInboxRows(db, { ...pickRows(state), accountIds, skipHiddenChats: true })
    .filter(({ item }) => isWanted(item, state))
    .filter(({ item }) => !isOpen || !settledCopies.has(nameEntry(item)));
  const newest = leaveOutOlderCopies(rows, repeatedChats, ({ item }) => item);
  return leaveOutCopies(db, newest, ({ item }) => item.channelId).map((row) => ({
    ...describeInboxItem(db, row.item),
    messageId: pickMessageId(db, row),
  }));
}

/** Lists what was put off, what comes back first on top. */
function listSnoozed(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): ReadonlyArray<Record<string, unknown>> {
  const rows = sqlAll<{ readonly id: string; readonly untilMs: number }>(
    db,
    `SELECT inbox_id AS id, snoozed_until AS untilMs FROM local_triage_intent
     WHERE state = 'snoozed' AND snoozed_until IS NOT NULL`,
  );
  const untilMsById = new Map(rows.map(({ id, untilMs }) => [id, untilMs]));
  const untilMsOf = (entry: Record<string, unknown>) => untilMsById.get(String(entry["id"]));
  return listInboxInState(db, accountIds, "snoozed")
    .toSorted((a, b) => (untilMsOf(a) ?? Infinity) - (untilMsOf(b) ?? Infinity))
    .map((entry) => {
      const untilMs = untilMsOf(entry);
      return { ...entry, until: untilMs === undefined ? undefined : formatLocalIso(untilMs) };
    });
}

/** Lists reminders, the open ones by when they are due and the done ones by when they were. */
function listReminders(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  isDone: boolean,
): ReadonlyArray<Record<string, unknown>> {
  const accounts = filterAccounts(accountIds);
  const rows = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly title: string;
    readonly list_name: string;
    readonly notes: string;
    readonly at: number;
    readonly due_at: number | null;
    readonly is_all_day: number;
    readonly flagged: number;
  }>(
    db,
    `SELECT i.id, r.account_id, r.title, r.list_name, r.notes, r.due_at, r.is_all_day,
            coalesce((SELECT flagged_override FROM local_triage_intent
                      WHERE inbox_id = 'rem-' || r.id), r.flagged) AS flagged,
            IFNULL(r.completed_at, r.created_at) AS at
     FROM reminders_index r JOIN items i ON i.thread_id = r.id AND i.source = 'reminders'
     WHERE r.${accounts.sql} AND r.is_included = 1 AND r.completed = ?
     ORDER BY r.completed_at IS NULL, at DESC`,
    ...accounts.ids,
    isDone ? 1 : 0,
  );
  const dueMsOf = ({ due_at: dueAt, is_all_day: allDay }: (typeof rows)[number]) =>
    dueAt === null ? Infinity : resolveDueTime({ dueAt, isAllDay: allDay === 1 });
  const listed = isDone ? rows : rows.toSorted((a, b) => dueMsOf(a) - dueMsOf(b) || 0);
  return listed.map((row) => ({
    id: row.id,
    kind: "reminder",
    accountId: row.account_id,
    from: row.list_name,
    title: row.title,
    snippet: row.notes,
    at: formatLocalIso(row.at),
    flagged: row.flagged === 1,
    ...describeReminderState(db, row.id),
  }));
}

/** Lists what others wrote in chats that names the person, the newest first. */
function listMentions(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): ReadonlyArray<Record<string, unknown>> {
  const accounts = filterAccounts(accountIds);
  const rows = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly chat_id: string;
    readonly chat_name: string;
    readonly sender_name: string;
    readonly sender_email: string;
    readonly snippet: string;
    readonly created_at: number;
  }>(
    db,
    `SELECT i.id, i.account_id, c.id AS chat_id, c.name AS chat_name, i.sender_name,
            i.sender_email, i.snippet, i.created_at
     FROM containers c JOIN items i ON i.container_id = c.id
     WHERE c.${accounts.sql} AND c.is_included = 1
       AND (i.flags_mask & 24) = 16
       AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0
     ORDER BY i.created_at DESC`,
    ...accounts.ids,
  );
  return leaveOutCopies(db, rows, ({ chat_id: chatId }) => chatId).map((row) => ({
    id: row.id,
    kind: "channel",
    accountId: row.account_id,
    from: row.sender_name,
    fromEmail: row.sender_email || undefined,
    title: row.chat_name,
    snippet: row.snippet,
    at: formatLocalIso(row.created_at),
  }));
}

/** Which state to list, as of when, and in which of the allowed accounts when not in all. */
export interface ListedState {
  readonly state: EntryState;
  readonly nowMs: number;
  readonly onlyIn?: ReadonlyArray<string> | undefined;
  readonly kind?: SearchRequest["kind"];
}

/** Lists what is in one state in the allowed accounts. */
export async function listByState(
  store: StoreDb,
  allowedIds: ReadonlyArray<string>,
  { state, nowMs, onlyIn, kind, searchOwnMail }: ListedState & Pick<OwedRequest, "searchOwnMail">,
): Promise<ReadonlyArray<Record<string, unknown>>> {
  const { db } = store;
  const accountIds = allowedIds.filter((id) => onlyIn?.includes(id) ?? true);
  switch (state) {
    case "waiting": {
      const request = { sinceMs: nowMs, nowMs, limit: EVERYONE };
      return (await catchUpScoped(store, accountIds, request)).waitingForAnswer;
    }
    case "owed":
      return listOwed(db, accountIds, { nowMs, kind, searchOwnMail });
    case "open":
    case "done":
      return listReminders(db, accountIds, state === "done");
    case "mentioned":
      return listMentions(db, accountIds);
    case "snoozed":
      return listSnoozed(db, accountIds);
    case "inbox":
    case "unread":
    case "flagged":
    case "settled":
    case "archived":
      return listInboxInState(db, accountIds, state);
  }
}
