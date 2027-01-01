// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { sqlGet } from "../../../store/queryRows.ts";
import { queryNoteBody } from "../../../store/SnapshotExtrasQuery.ts";
import { getMailReader } from "../../appModules.ts";
import { findNamedItemId } from "../../inbox/store/OpenedItemQuery.ts";
import { shownMessageId, type StoredMailIdentity } from "../../mail/store/mailIdentity.ts";
import { resolveDueTime } from "../../reminders/store/reminderDue.ts";
import { queryReminderSteps } from "../../reminders/store/ReminderExtras.ts";
import { readScopedChat } from "./scopedChatRead.ts";
import { queryIncludedChatIds } from "./scopedChats.ts";
import { readDraft } from "./scopedDraftRead.ts";
import { findEvent } from "./ScopedEvents.ts";
import {
  type AccountFilter,
  filterAccounts,
  formatLocalIso,
  type ReadRequest,
  type ScopedItem,
} from "./ScopedItem.ts";

interface ItemRow extends StoredMailIdentity {
  readonly id: string;
  readonly source: string;
  readonly thread_id: string;
  readonly container_id: string | null;
  readonly subject: string;
  readonly snippet: string;
}

/** Reads what a reminder says besides its title. */
function readReminder(db: DatabaseSync, reminderId: string) {
  const reminder = sqlGet<{
    readonly list_name: string;
    readonly due_at: number | null;
    readonly is_all_day: number;
    readonly completed: number;
    readonly notes: string;
  }>(
    db,
    `SELECT list_name, due_at, is_all_day, completed, notes FROM reminders_index WHERE id = ?`,
    reminderId,
  );
  const dueAt = reminder?.due_at ?? undefined;
  const steps = (queryReminderSteps(db).get(reminderId) ?? []).map(
    ({ title, isDone }) => `${isDone ? "[x]" : "[ ]"} ${title}`,
  );
  const allDay = reminder?.is_all_day === 1;
  return {
    kind: "reminder" as const,
    list: reminder?.list_name,
    dueAt:
      dueAt === undefined ? undefined : formatLocalIso(resolveDueTime({ dueAt, isAllDay: allDay })),
    allDay,
    completed: reminder?.completed === 1,
    notes: reminder?.notes || undefined,
    steps: steps.length === 0 ? undefined : steps,
  };
}

function readStoredItem(
  db: DatabaseSync,
  accounts: AccountFilter,
  { item, request }: { readonly item: ItemRow; readonly request: ReadRequest },
): ScopedItem | undefined {
  if (item.source === "mail") {
    return getMailReader().threads.readForAgent(
      db,
      {
        storedId: shownMessageId(item),
        threadId: item.thread_id,
        accountId: item.account_id,
        subject: item.subject,
      },
      request,
    );
  }
  if (isChatSource(item.source)) {
    const chatId = item.container_id ?? "";
    return readScopedChat(db, accounts, { chatId, messageId: item.id, request });
  }
  const base = { id: item.id, accountId: item.account_id, title: item.subject };
  if (item.source === "notes") {
    const note = queryNoteBody(db, item.thread_id);
    if (note?.locked === true) return undefined;
    const text = note?.bodyText ?? item.snippet;
    return { kind: "note", ...base, text, updatedAt: formatLocalIso(item.created_at) };
  }
  if (item.source !== "reminders") return undefined;
  return { ...base, ...readReminder(db, item.thread_id) };
}

function findStoredItem(
  db: DatabaseSync,
  accounts: AccountFilter,
  ids: ReadonlyArray<string>,
): ItemRow | undefined {
  return sqlGet<ItemRow>(
    db,
    `SELECT id, account_id, source, thread_id, container_id, created_at, subject, snippet,
            external_id, global_key, sender_email
     FROM items WHERE id IN (${ids.map(() => "?").join(", ")}) AND ${accounts.sql} LIMIT 1`,
    ...ids,
    ...accounts.ids,
  );
}

function readInboxEntry(
  db: DatabaseSync,
  accounts: AccountFilter,
  { id, request }: { readonly id: string; readonly request: ReadRequest },
): ScopedItem | undefined {
  const entry = sqlGet<{
    readonly id: string;
    readonly account_id: string;
    readonly kind: string;
    readonly target_id: string;
    readonly thread_id: string;
    readonly channel_id: string | null;
    readonly title: string;
    readonly snippet: string;
  }>(
    db,
    `SELECT id, account_id, kind, target_id, thread_id, channel_id, title, snippet
     FROM inbox_items
     WHERE id = ? AND NOT (kind = 'agent' AND state = 'deleted') AND ${accounts.sql}`,
    id,
    ...accounts.ids,
  );
  if (entry === undefined) return undefined;
  if (entry.kind === "mail") {
    return getMailReader().threads.readForAgent(
      db,
      {
        storedId: entry.id,
        threadId: entry.thread_id,
        accountId: entry.account_id,
        subject: entry.title,
      },
      request,
    );
  }
  if (entry.kind === "calendar") return findEvent(db, accounts, entry.target_id);
  const isInHiddenChat =
    entry.channel_id !== null &&
    !queryIncludedChatIds(db, accounts.ids, [entry.channel_id]).has(entry.channel_id);
  if (isInHiddenChat) return undefined;
  if (entry.kind === "agent") {
    const base = { kind: "draft", id: entry.id, accountId: entry.account_id } as const;
    return { ...base, title: entry.title, text: entry.snippet, ...readDraft(db, entry.id) };
  }
  if (entry.channel_id !== null) {
    return readScopedChat(db, accounts, { chatId: entry.channel_id, request });
  }
  const item = findStoredItem(db, accounts, [entry.target_id, `item-${entry.thread_id}`]);
  return item === undefined ? undefined : readStoredItem(db, accounts, { item, request });
}

/** Opens any id returned by the inbox, search, chat or calendar lists, or nothing when out of reach. */
export function readScopedItem(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  request: ReadRequest,
): ScopedItem | undefined {
  const { id } = request;
  const accounts = filterAccounts(accountIds);
  const item = findStoredItem(db, accounts, [findNamedItemId(db, id) ?? id]);
  if (item !== undefined) return readStoredItem(db, accounts, { item, request });
  const mail = getMailReader().threads.findFolderMail(db, accountIds, id);
  if (mail !== undefined)
    return getMailReader().threads.readForAgent(db, { ...mail, storedId: mail.messageId }, request);
  return (
    readInboxEntry(db, accounts, { id, request }) ??
    findEvent(db, accounts, id) ??
    readScopedChat(db, accounts, { chatId: id, request })
  );
}
