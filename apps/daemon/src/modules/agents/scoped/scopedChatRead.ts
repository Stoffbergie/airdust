import type { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { DELETED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { queryMessageFiles } from "../../chat/store/messages/chatFiles.ts";
import type { BodyRow } from "../../chat/store/messages/chatMessageBody.ts";
import { parseChatReactions } from "../../chat/store/messages/storedReactions.ts";
import { readPersonNames } from "../../chat/store/people/storedChatPeople.ts";
import { listEarlierLinks, listQuotedWith } from "./scopedChatExtras.ts";
import { writeChatText, writeReactions } from "./scopedChatText.ts";
import {
  type AccountFilter,
  formatLocalIso,
  type ReadRequest,
  type ScopedItem,
} from "./ScopedItem.ts";
import type { Page } from "./scopedPages.ts";

const CHAT_MESSAGE_LIMIT = 40;

interface ChatRow {
  readonly account_id: string;
  readonly name: string;
  readonly kind: string;
  readonly source: string;
}

interface ChatMessageRow extends BodyRow {
  readonly id: string;
  readonly sender_name: string;
  readonly created_at: number;
  readonly edited_at: number | null;
  readonly flags_mask: number;
  readonly reactions_json: string;
  readonly parent_item_id: string | null;
  readonly reply_count: number;
}

/** The messages one answer is about: those of a chat, or of one thread in it. */
interface Conversation {
  readonly chatId: string;
  readonly accountId: string;
  readonly threadId: string | undefined;
}

const MESSAGE_SELECT = `SELECT i.id, i.sender_name, i.created_at, i.edited_at, i.flags_mask,
    i.snippet, i.reactions_json, i.parent_item_id, i.reply_count, b.rich_codec, b.rich_ir_blob
  FROM items i LEFT JOIN item_blobs b ON b.item_rowid = i.rowid`;
const IN_CONVERSATION_SQL = `i.container_id = ?1 AND +i.account_id = ?2
  AND (?3 IS NULL OR i.parent_item_id = ?3)`;

/** Prepares the messages of one answer to be described, with the names of who reacted to them. */
function createDescriber(
  db: DatabaseSync,
  { chatId, accountId }: Conversation,
  rows: ReadonlyArray<ChatMessageRow>,
): (message: ChatMessageRow) => Record<string, unknown> {
  const reactionsById = new Map(
    rows.map(({ id, reactions_json: stored }) => [id, parseChatReactions(stored)]),
  );
  const reactors = [...reactionsById.values()].flat().flatMap(({ by = [] }) => by);
  const names = readPersonNames(db, { accountId, chatId }, reactors);
  return (message) =>
    describeChatMessage(
      db,
      chatId,
      message,
      writeReactions(reactionsById.get(message.id) ?? [], (id) => names.get(id)),
    );
}

function describeChatMessage(
  db: DatabaseSync,
  chatId: string,
  message: ChatMessageRow,
  reactions: string | undefined,
): Record<string, unknown> {
  const files = queryMessageFiles(db, message.id);
  const said = files.flatMap(({ voiceText }) =>
    voiceText ? `Said in the voice message: ${voiceText}` : [],
  );
  return {
    id: message.id,
    from: message.sender_name,
    at: formatLocalIso(message.created_at),
    text: [writeChatText(db, chatId, message), ...said].filter((part) => part !== "").join("\n"),
    edited: message.edited_at !== null || undefined,
    deleted: (message.flags_mask & DELETED_FLAG) !== 0 || undefined,
    reactions,
    replyTo: message.parent_item_id ?? undefined,
    replies: message.reply_count || undefined,
    attachments: files.length > 0 ? files.map(({ name }) => name) : undefined,
  };
}

/**
 * Finds the first message of the thread a message is in. A chat in Teams or WhatsApp has answers
 * that quote a message, but no threads. Next to a message of the chat itself it goes on in the
 * chat, also when the message that was opened got its first answer since.
 */
function findThreadId(
  db: DatabaseSync,
  chat: ChatRow,
  { messageId, beside }: { readonly messageId: string | undefined } & Pick<ReadRequest, "beside">,
): string | undefined {
  const hasThreads = chat.kind === "channel" || chat.source === "slack";
  if (!hasThreads || messageId === undefined) return undefined;
  const thread = sqlGet<{ readonly id: string }>(
    db,
    `SELECT coalesce(parent_item_id, id) AS id FROM items
     WHERE id = ?1 AND (parent_item_id IS NOT NULL OR reply_count > 0
       OR EXISTS (SELECT 1 FROM items reply WHERE reply.parent_item_id = ?1))`,
    messageId,
  );
  if (thread === undefined || beside === undefined) return thread?.id;
  const isInThread = sqlGet(
    db,
    `SELECT 1 FROM items WHERE id = ? AND parent_item_id = ?`,
    beside.messageId,
    thread.id,
  );
  return isInThread === undefined ? undefined : thread.id;
}

/** Whether a message is still there. Next to a deleted one there is no telling what comes. */
function hasMessage(db: DatabaseSync, messageId: string): boolean {
  return sqlGet(db, `SELECT 1 FROM items WHERE id = ?`, messageId) !== undefined;
}

/** Counts the messages after the given one. */
function countLater(
  db: DatabaseSync,
  { chatId, accountId, threadId }: Conversation,
  messageId: string,
): number {
  const later = sqlGet<{ readonly amount: number }>(
    db,
    `SELECT count(*) AS amount FROM items i WHERE ${IN_CONVERSATION_SQL}
       AND (i.created_at, -i.rowid) > (SELECT created_at, -rowid FROM items WHERE id = ?4)`,
    chatId,
    accountId,
    threadId ?? null,
    messageId,
  );
  return later?.amount ?? 0;
}

/**
 * Picks how many of the newest messages to skip, which are a few less than those after the given
 * one. Next to a message there can be fewer messages than fit on a page.
 */
function pickPage(
  db: DatabaseSync,
  conversation: Conversation,
  about: {
    readonly messageId: string | undefined;
    readonly beside: ReadRequest["beside"];
    readonly limit: number;
  },
): Page {
  const { messageId, beside, limit } = about;
  if (beside !== undefined) {
    const later = countLater(db, conversation, beside.messageId);
    if (!beside.isAfter) return { offset: later + 1, limit };
    return { offset: Math.max(0, later - limit), limit: Math.min(limit, later) };
  }
  if (messageId === undefined || messageId === conversation.threadId) {
    return { offset: 0, limit };
  }
  const later = countLater(db, conversation, messageId);
  return { offset: Math.max(0, later - Math.floor(limit / 4)), limit };
}

/** Reads the first message of a thread, which is on every page of it. */
function readThreadStart(
  db: DatabaseSync,
  threadId: string | undefined,
): ReadonlyArray<ChatMessageRow> {
  if (threadId === undefined) return [];
  return sqlAll<ChatMessageRow>(db, `${MESSAGE_SELECT} WHERE i.id = ?`, threadId);
}

/**
 * Reads what belongs to one message of a chat and stands too far from it to be shown with it: what
 * it answers and is answered with, and the links from before.
 */
function readFromFurtherAway(
  db: DatabaseSync,
  { chatId, threadId }: Conversation,
  about: {
    readonly messageId: string;
    readonly threadStart: ReadonlyArray<ChatMessageRow>;
    readonly shown: ReadonlyArray<ChatMessageRow>;
  },
) {
  const { messageId, threadStart, shown } = about;
  const shownIds = [...threadStart, ...shown].map(({ id }) => id);
  const isInThread = threadId !== undefined;
  const ids = listQuotedWith(db, messageId, { isInThread, shownIds });
  const places = ids.map(() => "?").join(", ");
  const quoted =
    ids.length === 0
      ? []
      : sqlAll<ChatMessageRow>(db, `${MESSAGE_SELECT} WHERE i.id IN (${places})`, ...ids);
  const [first] = shown;
  const earlierLinks =
    first === undefined
      ? []
      : listEarlierLinks(db, {
          chatId,
          threadId,
          beforeMs: first.created_at,
          shown: [...threadStart, ...shown, ...quoted],
        });
  return { quoted, earlierLinks: earlierLinks.length === 0 ? undefined : earlierLinks };
}

const NOTHING_FURTHER = { quoted: [], earlierLinks: undefined };

/** Reads one page of a conversation, the newest first, and one message more when there is one. */
function readNewest(
  db: DatabaseSync,
  { chatId, accountId, threadId }: Conversation,
  { limit, offset }: Page,
): ReadonlyArray<ChatMessageRow> {
  return sqlAll<ChatMessageRow>(
    db,
    `${MESSAGE_SELECT} WHERE ${IN_CONVERSATION_SQL}
     ORDER BY i.created_at DESC, i.rowid ASC LIMIT ?4 OFFSET ?5`,
    chatId,
    accountId,
    threadId ?? null,
    limit + 1,
    offset,
  );
}

/**
 * Reads the newest messages of a chat. With the id of a message it reads the thread that one is in,
 * or the part of the chat around it with what belongs to it from further away.
 */
export function readScopedChat(
  db: DatabaseSync,
  accounts: AccountFilter,
  target: {
    readonly chatId: string;
    readonly messageId?: string | undefined;
    readonly request: ReadRequest;
  },
): ScopedItem | undefined {
  const { chatId, messageId, request } = target;
  const chat = sqlGet<ChatRow>(
    db,
    `SELECT account_id, name, kind, source FROM containers
     WHERE id = ? AND is_included = 1 AND ${accounts.sql}`,
    chatId,
    ...accounts.ids,
  );
  if (chat === undefined) return undefined;
  const beside =
    request.beside && hasMessage(db, request.beside.messageId) ? request.beside : undefined;
  const threadId = findThreadId(db, chat, { messageId, beside });
  const threadStart = readThreadStart(db, threadId);
  const pageLimit = Math.max(1, (request.limit ?? CHAT_MESSAGE_LIMIT) - threadStart.length);
  const conversation = { chatId, accountId: chat.account_id, threadId };
  const usual = pickPage(db, conversation, { messageId, beside, limit: pageLimit });
  const { offset = usual.offset } = request;
  const { limit } = usual;
  const found = readNewest(db, conversation, { limit, offset });
  const shown = found.slice(0, limit).reverse();
  const { quoted, earlierLinks } =
    messageId === undefined || beside !== undefined || offset !== usual.offset
      ? NOTHING_FURTHER
      : readFromFurtherAway(db, conversation, { messageId, threadStart, shown });
  const messages = [...threadStart, ...quoted, ...shown].toSorted(
    (a, b) => a.created_at - b.created_at,
  );
  const describe = createDescriber(db, conversation, messages);
  const hasEarlierMessages = found.length > limit;
  return {
    kind: "chat",
    id: chatId,
    threadId,
    accountId: chat.account_id,
    title: chat.name,
    hasEarlierMessages,
    hasLaterMessages: offset > 0,
    nextOffset: hasEarlierMessages ? offset + limit : undefined,
    laterOffset: offset > 0 ? Math.max(0, offset - limit) : undefined,
    messages: messages.map((message) => ({
      ...describe(message),
      asked: message.id === messageId || undefined,
      fromFurtherAway: quoted.includes(message) || undefined,
    })),
    earlierLinks,
  };
}
