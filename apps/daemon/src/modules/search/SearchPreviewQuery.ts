import type { DatabaseSync } from "node:sqlite";

import type {
  CalendarEventView,
  ChatMessageView,
  SearchPreviewView,
  SearchResultView,
} from "@airdust/contracts";
import { blocksToText } from "@airdust/shared/notes/noteText";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { IS_SWITCHED_ON_SQL, queryNoteDocument } from "../../store/SnapshotExtrasQuery.ts";
import { getMailReader } from "../appModules.ts";
import { queryCalendarEventById } from "../calendar/store/CalendarViewQuery.ts";
import { toPlainDescription } from "../calendar/store/eventDescription.ts";
import { queryChatMessages } from "../chat/store/ChatQueries.ts";
import type { ChatClock } from "../chat/store/messages/chatTimeLabels.ts";
import { queryChatPerson } from "../chat/store/people/ChatPersonQuery.ts";
import { resolveTeamsDmPersonKey } from "../chat/store/people/newChatPeople.ts";
import { queryHoverPeek } from "../inbox/store/InboxPeekQuery.ts";
import { findNamedItemId } from "../inbox/store/OpenedItemQuery.ts";
import { describeDue } from "../reminders/store/reminderDue.ts";

const MESSAGE_COUNT = 8;
const PERSON_MESSAGE_COUNT = 4;
const MESSAGES_AFTER_FOUND = 3;
const MAX_TEXT_LENGTH = 4000;
const MAX_NAMED_GUESTS = 4;

type TextPreview = Extract<SearchPreviewView, { readonly kind: "text" }>;

function toTextPreview(
  text: string,
  facts: ReadonlyArray<string | undefined>,
  writer?: TextPreview["writer"],
): TextPreview {
  const paragraphs = text.slice(0, MAX_TEXT_LENGTH).split(/\n{2,}/);
  return {
    kind: "text",
    writer,
    facts: facts.flatMap((fact) => fact || []),
    paragraphs: paragraphs.map((part) => part.trim()).filter((part) => part !== ""),
  };
}

/** Finds the message to end at, so that a few after the found one show as well. */
function findLastShownId(db: DatabaseSync, chatId: string, foundId: string): string {
  const later = sqlAll<{ readonly id: string }>(
    db,
    `SELECT later.id FROM items found JOIN items later
       ON later.container_id = found.container_id
       AND later.parent_item_id IS found.parent_item_id
       AND later.created_at >= found.created_at
       AND (later.created_at, later.external_id) > (found.created_at, found.external_id)
     WHERE found.id = ? AND found.container_id = ?
     ORDER BY later.created_at, later.external_id LIMIT ?`,
    foundId,
    chatId,
    MESSAGES_AFTER_FOUND,
  );
  return later.at(-1)?.id ?? foundId;
}

/** The found message with some around it. Only those before it, when the ones after are not whole. */
function readAroundFound(
  db: DatabaseSync,
  found: {
    readonly chatId: string;
    readonly targetId: string;
    readonly threadParentId: string | undefined;
  },
  clock: ChatClock,
): SearchPreviewView | undefined {
  const { chatId, targetId, threadParentId } = found;
  const readUpTo = (endsAtMessageId: string) =>
    queryChatMessages(db, {
      channelId: chatId,
      parentId: threadParentId,
      includeParent: true,
      limit: MESSAGE_COUNT,
      endsAtMessageId,
      clock,
    });
  const hasFound = (messages: ReadonlyArray<ChatMessageView>) =>
    messages.some(({ id }) => id === targetId);
  const around = readUpTo(findLastShownId(db, chatId, targetId));
  const messages = hasFound(around) ? around : readUpTo(targetId);
  return hasFound(messages) ? { kind: "chat", messages, foundId: targetId } : undefined;
}

function readLastMessages(
  db: DatabaseSync,
  chatId: string,
  { count, clock }: { readonly count: number; readonly clock: ChatClock },
) {
  return queryChatMessages(db, {
    channelId: chatId,
    limit: MESSAGE_COUNT,
    showsQuotingReplies: true,
    clock,
  }).slice(-count);
}

/** Someone without a chat of their own is known in every chat of their account. */
function findChatKnowing(db: DatabaseSync, { chatId, accountId }: SearchResultView) {
  return sqlGet<{ readonly id: string }>(
    db,
    `SELECT id FROM containers
     WHERE ${IS_SWITCHED_ON_SQL} AND (id = ?1 OR (?1 IS NULL AND account_id = ?2))
     LIMIT 1`,
    chatId ?? null,
    accountId,
  )?.id;
}

/** An older chat of Teams names someone by the chat itself, so its members say who they are. */
function findPersonId(db: DatabaseSync, { accountId, chatId, personId }: SearchResultView) {
  if (chatId === undefined || personId?.startsWith("19:") !== true) return personId;
  const own = sqlAll<{ readonly person_key: string }>(
    db,
    `SELECT person_key FROM chat_people WHERE account_id = ? AND is_self = 1`,
    accountId,
  );
  const excludedKeys = new Set(own.map((row) => row.person_key));
  return resolveTeamsDmPersonKey({ db, dmId: chatId, excludedKeys }) ?? personId;
}

function readPerson(
  db: DatabaseSync,
  result: SearchResultView,
  clock: ChatClock,
): SearchPreviewView {
  const { chatId } = result;
  const personId = findPersonId(db, result);
  const channelId = findChatKnowing(db, result);
  const isKnown = channelId !== undefined && personId !== undefined;
  const person = isKnown ? queryChatPerson(db, { channelId, personId }, clock) : undefined;
  return {
    kind: "chat",
    messages:
      chatId === undefined
        ? []
        : readLastMessages(db, chatId, { count: PERSON_MESSAGE_COUNT, clock }),
    person: person?.isSelf === true ? undefined : person,
  };
}

function readMailMessage(db: DatabaseSync, shownId: string, nowMs: number) {
  const stored = sqlGet<{ readonly thread_id: string; readonly account_id: string }>(
    db,
    `SELECT i.thread_id, i.account_id FROM items i JOIN accounts a ON a.id = i.account_id
     WHERE i.id = ? AND i.source = 'mail' AND a.enabled = 1`,
    findNamedItemId(db, shownId) ?? "",
  );
  if (stored === undefined) {
    const conversation = getMailReader().threads.readDetail(db, shownId, nowMs);
    return conversation?.messages.find(({ id }) => id === conversation.messageToAnswerId);
  }
  const thread = { threadId: stored.thread_id, accountId: stored.account_id };
  return getMailReader().threads.readMessages({ db, nowMs }, thread, new Set([shownId]))[0];
}

function readMail(db: DatabaseSync, shownId: string, nowMs: number): SearchPreviewView | undefined {
  const mail = readMailMessage(db, shownId, nowMs);
  if (mail === undefined) return undefined;
  const { senderName, senderEmail, initials, tint, avatarUrl, bodyParagraphs, snippet } = mail;
  const text = bodyParagraphs.length > 0 ? bodyParagraphs.join("\n\n") : snippet;
  const name = senderName || senderEmail;
  return toTextPreview(text, [], { name, email: senderEmail, initials, tint, avatarUrl });
}

function readDraft(
  db: DatabaseSync,
  inboxId: string,
  clock: ChatClock,
): SearchPreviewView | undefined {
  const draft = queryHoverPeek(db, inboxId, clock);
  if (draft?.kind !== "agent") return undefined;
  return toTextPreview(draft.text, [draft.recipients.join(", ")]);
}

function listGuests({ attendees }: CalendarEventView): string {
  const names = attendees.map(({ name, email }) => name || email);
  const shown = names.slice(0, MAX_NAMED_GUESTS).join(", ");
  const otherCount = names.length - MAX_NAMED_GUESTS;
  return otherCount > 0 ? `${shown} and ${String(otherCount)} more` : shown;
}

function readEvent(
  db: DatabaseSync,
  eventId: string,
  { nowMs, useUtc }: ChatClock,
): SearchPreviewView | undefined {
  const mode = useUtc ? "local-fixtures" : "live";
  const event = queryCalendarEventById(db, { eventId, mode, nowMs });
  if (event === undefined) return undefined;
  const { dayLabel, timeRange, locationName, description, isCancelled } = event;
  const when = `${dayLabel}, ${timeRange}`;
  return toTextPreview(toPlainDescription(description), [
    isCancelled ? "Cancelled" : undefined,
    when,
    locationName,
    listGuests(event),
  ]);
}

function readReminder(
  db: DatabaseSync,
  reminderId: string,
  nowMs: number,
): SearchPreviewView | undefined {
  const row = sqlGet<{
    readonly list_name: string;
    readonly notes: string;
    readonly due_at: number | null;
    readonly is_all_day: number;
  }>(
    db,
    `SELECT list_name, notes, due_at, is_all_day FROM reminders_index
     WHERE id = ? AND ${IS_SWITCHED_ON_SQL} AND is_included = 1`,
    reminderId,
  );
  if (row === undefined) return undefined;
  const { due_at: dueAt, is_all_day: isAllDay } = row;
  const dueLabel =
    dueAt === null ? undefined : describeDue({ dueAt, isAllDay: isAllDay === 1 }, nowMs);
  return toTextPreview(row.notes, [dueLabel, row.list_name]);
}

function readNote(db: DatabaseSync, noteId: string): SearchPreviewView | undefined {
  const note = queryNoteDocument(db, noteId);
  return note && toTextPreview(blocksToText(note.blocks), []);
}

/** Reads what the search window shows of a result, only from what is on this Mac. */
export function querySearchPreview(
  db: DatabaseSync,
  result: SearchResultView,
  clock: ChatClock,
): SearchPreviewView | undefined {
  const { kind, chatId, targetId, threadParentId } = result;
  if (kind === "person") return readPerson(db, result, clock);
  if (targetId === undefined) {
    if (chatId === undefined) return undefined;
    return {
      kind: "chat",
      messages: readLastMessages(db, chatId, { count: MESSAGE_COUNT, clock }),
    };
  }
  if (chatId !== undefined) return readAroundFound(db, { chatId, targetId, threadParentId }, clock);
  if (kind === "event") return readEvent(db, targetId, clock);
  if (kind === "reminder") return readReminder(db, targetId, clock.nowMs);
  if (kind === "note") return readNote(db, targetId);
  return readMail(db, targetId, clock.nowMs) ?? readDraft(db, targetId, clock);
}
