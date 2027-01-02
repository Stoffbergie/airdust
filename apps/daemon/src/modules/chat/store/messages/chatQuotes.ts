import type { DatabaseSync } from "node:sqlite";

import type {
  AnsweredMessage,
  AvatarTint,
  ChatBodyBlock,
  ChatMessageView,
  ChatTextSpan,
} from "@airdust/contracts";
import { nameWordlessMessage } from "@airdust/shared/chat/nameWordless";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { readPersonPictureUrl } from "../../../people/store/personPictures.ts";
import { UNNAMED_PERSON } from "../../messages/chatMessage.ts";
import { type ChatSenderRow, readSenderAvatarUrl } from "../list/chatAvatars.ts";
import { DELETED_FLAG } from "../list/shownInChannel.ts";
import { type ChatClock, formatChatActivityTime } from "./chatTimeLabels.ts";

/** What is known of where a message that somebody passed on is from. */
interface PassedOnFrom {
  readonly channelExternalId?: string | undefined;
  readonly channelName?: string | undefined;
  readonly personId?: string | undefined;
  readonly isReply: boolean;
  /** Set when its words do not start with who wrote them. */
  readonly isUnnamed?: boolean | undefined;
}

/** A block as it is stored. A quote then has the id its provider gave the message it repeats. */
export interface StoredChatBlock extends Omit<ChatBodyBlock, "quoted"> {
  readonly quotedExternalId?: string | undefined;
  /** When that message was sent, where its id does not say so. */
  readonly quotedSentMs?: number | undefined;
  /** Only for a message that was passed on. */
  readonly passedOnFrom?: PassedOnFrom | undefined;
}

interface QuotedRow extends ChatSenderRow {
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly snippet: string;
  readonly created_at: number;
  readonly is_deleted: number;
}

interface ConversationRow {
  readonly id: string;
  readonly account_id: string;
  readonly source: string;
  readonly name: string;
  readonly kind: string;
  readonly complete_from_ms: number | null;
}

const SLACK_TS = /^\d+\.\d+$/;

/** Reads when a message was sent from the id Teams or Slack gave it: in milliseconds or seconds. */
export function readSentMs(externalId: string): number {
  return Number(externalId) * (SLACK_TS.test(externalId) ? 1000 : 1);
}

/** Quotes a stored message of a conversation, the way its provider will once it is answered. */
export function quoteStoredMessage(
  db: DatabaseSync,
  messageId: string,
  containerId: string,
): StoredChatBlock | undefined {
  const message = sqlGet<{
    readonly external_id: string;
    readonly sender_name: string;
    readonly snippet: string;
    readonly created_at: number;
  }>(
    db,
    `SELECT external_id, sender_name, snippet, created_at FROM items
     WHERE id = ? AND container_id = ? AND id NOT LIKE 'msg-local-%'
       AND (flags_mask & ${String(DELETED_FLAG)}) = 0`,
    messageId,
    containerId,
  );
  if (message === undefined) return undefined;
  return {
    kind: "quote",
    spans: [{ text: message.sender_name, bold: true }, { text: `\n${message.snippet}` }],
    quotedExternalId: message.external_id,
    quotedSentMs: message.created_at,
  };
}

/** Reads the words of a quoted message, or what it is when it has none. */
export function describeQuotedWords(
  db: DatabaseSync,
  messageId: string | undefined,
  row: Pick<QuotedRow, "snippet"> | undefined,
): string {
  const snippet = row?.snippet ?? "";
  if (snippet.trim() !== "") return snippet;
  const files = sqlAll<{ readonly filename: string }>(
    db,
    `SELECT filename FROM attachments WHERE item_id = ?`,
    messageId ?? "",
  );
  return nameWordlessMessage(files.map(({ filename }) => filename));
}

/** Tells of the message a text answers what its box shows of it, while that message is there. */
export function describeAnswered(
  db: DatabaseSync,
  messageId: string,
  containerId: string,
): AnsweredMessage | undefined {
  const row = findQuoted(db, messageId, containerId);
  if (row === undefined || row.is_deleted === 1) return undefined;
  const text = describeQuotedWords(db, messageId, row);
  return { messageId, author: row.is_self === 1 ? "You" : row.sender_name, text };
}

/** The first line of a quote is who wrote it, in bold. */
function splitAuthor([first, ...rest]: ReadonlyArray<ChatTextSpan>): {
  readonly name: string;
  readonly words: ReadonlyArray<ChatTextSpan>;
} | null {
  if (first?.bold !== true) return null;
  const [name = "", ...ownLines] = first.text.split("\n");
  const hasLineBreak = ownLines.length > 0 || rest[0]?.text.startsWith("\n") !== false;
  if (name.length === 0 || !hasLineBreak) return null;
  const [next, ...others] = rest;
  const words =
    ownLines.length > 0 || next === undefined
      ? [{ ...first, text: ownLines.join("\n") }, ...rest]
      : [{ ...next, text: next.text.slice(1) }, ...others];
  return { name, words: words.filter((span) => span.text.length > 0) };
}

function hasWords(spans: ReadonlyArray<ChatTextSpan>): boolean {
  return spans.some(({ text }) => text.trim() !== "");
}

/** Has a quote that only names who wrote it say that it is of a message. */
function fillEmptyQuote(block: ChatBodyBlock): ChatBodyBlock {
  const words = splitAuthor(block.spans)?.words ?? block.spans;
  if (hasWords(words)) return block;
  const lineBreak = block.spans.length === 0 ? "" : "\n";
  const named = { text: `${lineBreak}${nameWordlessMessage([])}` };
  return { ...block, spans: [...block.spans, named] };
}

/** What stands in the place of a deleted message, and of its words in a quote. */
export const DELETED_TEXT = "This message was deleted.";

/** Has the quotes of messages that were deleted say so, in place of their words. */
export function hideDeletedWords(
  db: DatabaseSync,
  containerId: string,
  blocks: ReadonlyArray<StoredChatBlock>,
): ReadonlyArray<StoredChatBlock> {
  const isOfDeleted = ({ quotedExternalId, passedOnFrom }: StoredChatBlock) =>
    quotedExternalId !== undefined &&
    passedOnFrom === undefined &&
    sqlGet(
      db,
      `SELECT 1 FROM containers c JOIN items i ON i.id = c.source || '-msg:' || c.id || ':' || ?
       WHERE c.id = ? AND (i.flags_mask & ${String(DELETED_FLAG)}) != 0`,
      quotedExternalId,
      containerId,
    ) !== undefined;
  return blocks.map((block) => {
    if (!isOfDeleted(block)) return block;
    const author = splitAuthor(block.spans)?.name;
    const named = author === undefined ? [] : [{ text: `${author}\n`, bold: true }];
    return { ...block, spans: [...named, { text: DELETED_TEXT }] };
  });
}

function findConversation(db: DatabaseSync, containerId: string): ConversationRow | undefined {
  return sqlGet<ConversationRow>(
    db,
    `SELECT id, account_id, source, name, kind,
       json_extract(meta_json, '$.completeFromMs') AS complete_from_ms
     FROM containers WHERE id = ? AND is_included = 1`,
    containerId,
  );
}

function findQuoted(
  db: DatabaseSync,
  messageId: string,
  containerId: string,
): QuotedRow | undefined {
  return sqlGet<QuotedRow>(
    db,
    `SELECT account_id, sender_subject_id, sender_name, sender_initials, sender_tint, snippet,
       sender_avatar_url, (flags_mask & 8) != 0 AS is_self, created_at,
       (flags_mask & ${String(DELETED_FLAG)}) != 0 AS is_deleted
     FROM items WHERE id = ? AND container_id = ?`,
    messageId,
    containerId,
  );
}

function describeStoredAuthor(db: DatabaseSync, row: QuotedRow) {
  return {
    author: row.sender_name,
    isSelf: row.is_self === 1,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: readSenderAvatarUrl(db, row),
  };
}

function describeNamedAuthor(
  db: DatabaseSync,
  accountId: string,
  name = UNNAMED_PERSON,
  personId = "",
) {
  const avatarUrl = readPersonPictureUrl(db, accountId, personId);
  return { author: name, isSelf: false, ...buildSenderVisual(name), avatarUrl };
}

function describePlace(from: PassedOnFrom, origin: ConversationRow | undefined) {
  if (origin?.kind === "dm") return "Direct message";
  const name = (origin?.name ?? from.channelName ?? "").replace(/^#/, "");
  if (name.length === 0) return undefined;
  return from.isReply ? `Thread in #${name}` : `#${name}`;
}

/** Finds the conversation of a quoted message, which has no row when it is not here or hidden. */
function findOrigin(db: DatabaseSync, here: ConversationRow, from: PassedOnFrom | undefined) {
  if (from?.channelExternalId === undefined) return { id: here.id, row: here };
  const id = `${here.account_id}:${from.channelExternalId}`;
  return { id, row: id === here.id ? here : findConversation(db, id) };
}

/** Finds the message a quote repeats. It has no id when it is not here and cannot be downloaded. */
function locateQuoted(
  db: DatabaseSync,
  here: ConversationRow,
  { quotedExternalId = "", passedOnFrom, ...quoted }: StoredChatBlock,
) {
  const origin = findOrigin(db, here, passedOnFrom);
  const messageId = `${here.source}-msg:${origin.id}:${quotedExternalId}`;
  const stored = origin.row && findQuoted(db, messageId, origin.id);
  const isDeleted = stored?.is_deleted === 1;
  const row = isDeleted ? undefined : stored;
  const { quotedSentMs = readSentMs(quotedExternalId) } = quoted;
  const sentMs = stored?.created_at ?? quotedSentMs;
  const isEarlier = !isDeleted && sentMs > 0 && sentMs < (origin.row?.complete_from_ms ?? 0);
  const canBeReached = row !== undefined || (isEarlier && passedOnFrom?.isReply !== true);
  const location = canBeReached ? { messageId, channelId: origin.id } : {};
  if (origin.id === here.id) return { row, sentMs, ...location, channelId: undefined };
  return {
    row,
    sentMs,
    ...location,
    place: passedOnFrom && describePlace(passedOnFrom, origin.row),
  };
}

/**
 * Tells what a reply in a thread of quotes answers. Leaves out the quote it starts with when that
 * is of the first message, or of `newestFromOthers` above it, as anyone takes it to answer those.
 */
function describeAnswer(
  message: ChatMessageView,
  newestFromOthers: string | undefined,
): ChatMessageView {
  const [start, ...rest]: ReadonlyArray<StoredChatBlock> = message.blocks;
  const isAnswer = start?.quotedExternalId !== undefined && start.passedOnFrom === undefined;
  if (!isAnswer || message.parentId === undefined) return message;
  const isExpected = [message.parentId, newestFromOthers].some((id) =>
    id?.endsWith(`:${String(start.quotedExternalId)}`),
  );
  if (!isExpected) {
    return { ...message, answersReply: true };
  }
  const saysMore = rest.length > 0 || message.attachments.length > 0;
  return saysMore ? { ...message, blocks: rest, hasHiddenAnswer: true } : message;
}

/** Goes through a thread of quotes from the top, and tells of each reply what it answers. */
export function createAnswerDescriber(): (
  message: ChatMessageView,
  writer: string,
) => ChatMessageView {
  const above: Array<{ readonly id: string; readonly writer: string }> = [];
  return (message, writer) => {
    const newestFromOthers = above.findLast((earlier) => earlier.writer !== writer)?.id;
    above.push({ id: message.id, writer });
    return describeAnswer(message, newestFromOthers);
  };
}

/**
 * Tells of the quotes in a conversation which message they repeat. A quote stays as it is when that
 * message was deleted, or is neither stored nor older than what is stored.
 */
export function createQuoteLinker(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): (blocks: ReadonlyArray<StoredChatBlock>) => ReadonlyArray<ChatBodyBlock> {
  const here = findConversation(db, channelId);

  const linkQuote = (stored: StoredChatBlock): ChatBodyBlock => {
    const { quotedExternalId, quotedSentMs: _, passedOnFrom, ...block } = stored;
    const isOfMessage = quotedExternalId !== undefined || passedOnFrom !== undefined;
    if (here === undefined || !isOfMessage) return block;
    const { row, sentMs, ...location } = locateQuoted(db, here, stored);
    if (location.messageId === undefined && passedOnFrom === undefined)
      return fillEmptyQuote(block);
    const said = passedOnFrom?.isUnnamed === true ? null : splitAuthor(block.spans);
    const author =
      row === undefined
        ? describeNamedAuthor(db, here.account_id, said?.name, passedOnFrom?.personId)
        : describeStoredAuthor(db, row);
    const time = sentMs > 0 ? formatChatActivityTime(sentMs, clock) : "";
    const words = said?.words ?? block.spans;
    return {
      ...block,
      spans: hasWords(words) ? words : [{ text: describeQuotedWords(db, location.messageId, row) }],
      quoted: { ...author, ...location, time },
    };
  };
  return (blocks) => hideDeletedWords(db, channelId, blocks).map(linkQuote);
}
