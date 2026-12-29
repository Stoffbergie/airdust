// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { AgentDraftDetailView, MailPerson } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import { shownMessageId, type StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { IS_WRITER_REVOKED } from "./AgentDraftQueries.ts";
import { findFolderMail } from "./FolderMailQuery.ts";
import { writeMailPerson } from "./mailCorrespondence.ts";
import { findNamedItemId } from "./OpenedItemQuery.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import { resolveDueTime } from "./reminderDue.ts";
import { queryReminderSteps } from "./ReminderExtras.ts";
import { readScopedChat } from "./scopedChatRead.ts";
import { queryIncludedChatIds } from "./scopedChats.ts";
import { findEvent } from "./ScopedEvents.ts";
import {
  type AccountFilter,
  filterAccounts,
  formatLocalIso,
  type ReadRequest,
  type ScopedItem,
} from "./ScopedItem.ts";
import { readMailThread } from "./ScopedMailThread.ts";
import { queryNoteBody } from "./SnapshotExtrasQuery.ts";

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
    return readMailThread(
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

function describeDraftState(draft: {
  readonly state: string;
  readonly is_agent_revoked: number;
}): string {
  if (draft.state === "approved") return "approved";
  if (draft.is_agent_revoked === 1) return "cannot be sent, as its connection was revoked";
  return "waits for my approval";
}

function describeAnswered({
  author,
  excerpt,
  isExcerptCut,
  isSenderOnly,
}: NonNullable<AgentDraftDetailView["parentContext"]>): string {
  if (isSenderOnly === true) return `${author} (what they wrote is not downloaded)`;
  return `${author}: ${excerpt}${isExcerptCut === true ? "… (cut short)" : ""}`;
}

/** Reads who a waiting draft is for and all of its text. The inbox has only the start of it. */
function readDraft(db: DatabaseSync, inboxId: string) {
  const draft = sqlGet<{
    readonly to_json: string;
    readonly cc_json: string;
    readonly body_paragraphs_json: string;
    readonly closing_text: string;
    readonly parent_context_json: string | null;
    readonly state: string;
    readonly is_agent_revoked: number;
  }>(
    db,
    `SELECT to_json, cc_json, body_paragraphs_json, closing_text, parent_context_json, state,
            ${IS_WRITER_REVOKED} AS is_agent_revoked
     FROM drafts d WHERE inbox_id = ?`,
    inboxId,
  );
  if (draft === undefined) return {};
  const paragraphs = parseJsonSafe<ReadonlyArray<string>>(draft.body_paragraphs_json, []);
  const answered = parseJsonSafe<AgentDraftDetailView["parentContext"]>(
    draft.parent_context_json,
    undefined,
  );
  return {
    state: describeDraftState(draft),
    answers: answered && describeAnswered(answered),
    to: parseJsonSafe<ReadonlyArray<MailPerson>>(draft.to_json, []).map(writeMailPerson),
    cc: parseJsonSafe<ReadonlyArray<MailPerson>>(draft.cc_json, []).map(writeMailPerson),
    text: [...paragraphs, draft.closing_text].filter(Boolean).join("\n\n"),
  };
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
    return readMailThread(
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
  const mail = findFolderMail(db, accountIds, id);
  if (mail !== undefined) return readMailThread(db, { ...mail, storedId: mail.messageId }, request);
  return (
    readInboxEntry(db, accounts, { id, request }) ??
    findEvent(db, accounts, id) ??
    readScopedChat(db, accounts, { chatId: id, request })
  );
}
