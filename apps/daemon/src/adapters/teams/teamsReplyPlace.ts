import type { ChatOutboxMessage } from "../../outbox/outboxPolicy.ts";
import { escapeHtml } from "../../outbox/writtenHtml.ts";
import { LAST_MESSAGE_COLUMNS_SQL, type LastMessageRow } from "../../store/ChatListQuery.ts";
import { findChatThreadRoot } from "../../store/chatThreadRoot.ts";
import { toPersonKey } from "../../store/personPictures.ts";
import { sqlGet } from "../../store/queryRows.ts";
import { isThreadedByQuotes } from "../../store/quotedThreads.ts";
import { DELETED_FLAG } from "../../store/shownInChannel.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { asString } from "../jsonValue.ts";
import { parseTeamsAccountId } from "./tokenCrypto.ts";

const PREVIEW_LENGTH = 100;

/** The quote a reply starts with in a chat, where Teams has no threads. */
export interface TeamsReplyQuote {
  readonly html: string;
  /** What Teams keeps beside the text to know which message is quoted, as JSON. */
  readonly quotedMessages: string;
}

/** For a reply that waits because the message it quotes is no longer there. */
export const QUOTE_GONE = "error:quote_gone";

interface TeamsReplyPlace {
  readonly parentExternalId?: string | undefined;
  readonly quote?: TeamsReplyQuote | undefined;
}

interface QuotedRow extends LastMessageRow {
  readonly external_id: string;
  readonly sender_subject_id: string;
  readonly own_name: string;
}

function shorten(text: string): string {
  const letters = Array.from(
    new Intl.Segmenter().segment(text.replaceAll(/\s+/g, " ").trim()),
    ({ segment }) => segment,
  );
  if (letters.length <= PREVIEW_LENGTH) return letters.join("");
  return `${letters.slice(0, PREVIEW_LENGTH).join("")}...`;
}

/** A thread of a conversation. */
interface TeamsThread {
  readonly channelId: string;
  readonly accountId: string;
  readonly parentId: string;
}

/** Quotes a stored message the way Teams does when somebody replies to it, unless it is deleted. */
function quoteMessage(
  store: StoreDb,
  { accountId, channelId }: TeamsThread,
  messageId: string,
): TeamsReplyQuote | undefined {
  const message = sqlGet<QuotedRow>(
    store.db,
    `SELECT m.external_id, m.sender_subject_id, a.display_name AS own_name,
       ${LAST_MESSAGE_COLUMNS_SQL}
     FROM items m JOIN accounts a ON a.id = m.account_id WHERE m.id = ? AND a.id = ?
       AND m.container_id = ?
       AND (m.flags_mask & ${String(DELETED_FLAG)}) = 0`,
    messageId,
    accountId,
    channelId,
  );
  if (message === undefined) return undefined;
  const isOwn = message.last_is_own === 1;
  const ownId = `8:orgid:${parseTeamsAccountId(accountId)?.oid ?? ""}`;
  const sender = isOwn ? ownId : toPersonKey(message.sender_subject_id);
  const name = isOwn ? message.own_name : (message.last_sender ?? "");
  const id = escapeHtml(message.external_id);
  return {
    html:
      `<blockquote itemscope itemtype="http://schema.skype.com/Reply" itemid="${id}">` +
      `<strong itemprop="mri" itemid="${escapeHtml(sender)}">${escapeHtml(name)}</strong>` +
      `<span itemprop="time" itemid="${id}"></span>` +
      `<p itemprop="preview">${escapeHtml(shorten(message.last_text))}</p></blockquote>`,
    quotedMessages: JSON.stringify([
      { messageId: message.external_id, sender, time: message.last_ms },
    ]),
  };
}

/**
 * Finds the quote a reply in a chat goes out with. A message that was picked to be answered is the
 * only one that is quoted then. Otherwise it is the one that was chosen when the reply was written,
 * or else the first of the thread.
 */
function findQuote(
  store: StoreDb,
  thread: TeamsThread,
  payload: ChatOutboxMessage["payload"],
): TeamsReplyQuote | undefined {
  const answersId = asString(payload["answersId"]);
  if (answersId.length > 0) return quoteMessage(store, thread, answersId);
  return (
    quoteMessage(store, thread, asString(payload["quotesId"])) ??
    quoteMessage(store, thread, thread.parentId)
  );
}

/**
 * Finds how a reply gets into its thread: at the address of the thread in a channel, and with a
 * quote in a chat. Says why not for a thread that is not of this conversation, and for a quote of a
 * message that is gone.
 */
export function placeTeamsReply(
  store: StoreDb,
  { accountId, payload }: ChatOutboxMessage,
  channelId: string,
): ({ readonly ok: true } & TeamsReplyPlace) | { readonly ok: false; readonly reason: string } {
  const thread = { channelId, accountId, parentId: asString(payload["parentId"]) };
  if (thread.parentId.length === 0) return { ok: true };
  const parentExternalId = findChatThreadRoot(store, thread);
  if (parentExternalId === undefined) return { ok: false, reason: "error:parent_channel_mismatch" };
  if (!isThreadedByQuotes(store.db, channelId)) return { ok: true, parentExternalId };
  if (payload["isWithoutQuote"] === 1) return { ok: true };
  const quote = findQuote(store, thread, payload);
  return quote === undefined ? { ok: false, reason: QUOTE_GONE } : { ok: true, quote };
}
