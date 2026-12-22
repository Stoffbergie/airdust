import type { MailReplyTargets, MailThreadDetail, MailThreadMessage } from "@airdust/contracts";
import { findShownMessage, rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

import { readShownMessage } from "../adapters/mail/attachmentReader.ts";
import { readShownFolderMessage } from "../adapters/mail/mailFolderEnvelope.ts";
import { decodeMimeHeaderWord } from "../adapters/mail/mailSyncHelpers.ts";
import { queryMailThreadDetail, queryMailThreadMessage } from "../store/MailDetailQuery.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  formatMailAddresses,
  type MailAddress,
  parseMailAddresses,
  withoutAddresses,
} from "./mailAddresses.ts";

const LOCAL_MESSAGE_ID_RE = /@airdust\.local>$/i;
const MESSAGE_ID_RE = /<[^<>\s]+>/g;
const GROUP_LABEL = /(?<=^|[,;])(?:"(?:\\.|[^"\\])*"|[^"\\,;:<>@()])+:/;
const QUOTED_TEXT = /(?<!\\)"(?:\\.|[^"\\])*"/;
const TRAILING_COMMENT = /(?<!\\)\((?:\\.|[^()\\])*\)(?=\s*(?:[,;]|$))/;
const LABELS_AND_COMMENTS_RE = new RegExp(
  `${GROUP_LABEL.source}|(${QUOTED_TEXT.source})|${TRAILING_COMMENT.source}`,
  "g",
);

/** Subject and threading headers of the message being answered. */
export interface ReplyThreading {
  readonly subject: string;
  readonly inReplyTo?: string | undefined;
  readonly references: string;
}

/** Parses one address header, without its group labels and comments, and decodes the names. */
export function headerAddresses(
  headers: ReadonlyMap<string, string>,
  name: string,
): Array<MailAddress> {
  const list = (headers.get(name) ?? "").replace(
    LABELS_AND_COMMENTS_RE,
    (_match, quoted: string | undefined) => quoted ?? "",
  );
  return parseMailAddresses(list).addresses.map((entry) => ({
    name: decodeMimeHeaderWord(entry.name),
    address: entry.address,
  }));
}

function readMessageHeaders(store: StoreDb, itemId: string): ReadonlyMap<string, string> {
  return readShownMessage(store, itemId)?.headers ?? new Map();
}

function ownMailAddresses(store: StoreDb): Array<string> {
  return sqlAll<{ readonly address: string }>(
    store.db,
    `SELECT address FROM accounts WHERE source = 'mail'`,
  ).map((row) => row.address);
}

function resolveReplyTargets(
  headers: ReadonlyMap<string, string>,
  sender: MailAddress,
  own: ReadonlyArray<string>,
): MailReplyTargets {
  const to = headerAddresses(headers, "to");
  const cc = headerAddresses(headers, "cc");
  const replyTo = withoutAddresses(headerAddresses(headers, "reply-to"), own);
  const sentByMe = own.some((address) => address.toLowerCase() === sender.address.toLowerCase());
  let reply = replyTo;
  if (reply.length === 0) reply = sentByMe ? withoutAddresses(to, own) : [sender];
  if (reply.length === 0) reply = [sender];
  const everyoneTo = withoutAddresses([...reply, ...to], own);
  const allTo = everyoneTo.length > 0 ? everyoneTo : reply;
  const allCc = withoutAddresses(cc, [...own, ...allTo.map((entry) => entry.address)]);
  return {
    reply: formatMailAddresses(reply),
    replyAllTo: formatMailAddresses(allTo),
    replyAllCc: formatMailAddresses(allCc),
    replyAllCount: allTo.length + allCc.length,
  };
}

/** Works out who a reply to this message goes to, from its own headers. */
export function queryReplyTargets(
  store: StoreDb,
  message: MailThreadMessage,
): MailReplyTargets | undefined {
  const headers = readMessageHeaders(store, message.id);
  const fromHeader = headerAddresses(headers, "from")[0];
  const sender = fromHeader ?? parseMailAddresses(message.senderEmail).addresses[0];
  if (sender === undefined) return undefined;
  const targets = resolveReplyTargets(headers, sender, ownMailAddresses(store));
  return { ...targets, isSenderOnly: headers.size === 0 && message.isPartial };
}

function withReplyTargets(store: StoreDb, message: MailThreadMessage): MailThreadMessage {
  if (message.isDeferred === true) return message;
  return { ...message, replyTargets: queryReplyTargets(store, message) };
}

/** Loads a mail thread with the recipients of a reply to each message that carries its body. */
export function queryMailThreadWithReplyTargets(
  store: StoreDb,
  inboxId: string,
  nowMs: number,
): MailThreadDetail | undefined {
  const detail = queryMailThreadDetail(store.db, inboxId, nowMs);
  if (detail === undefined) return undefined;
  const messages = detail.messages.map((message) => withReplyTargets(store, message));
  return { ...detail, messages };
}

/** Loads one message the thread left out, with the recipients of a reply to it. */
export function queryMailMessageWithReplyTargets(
  store: StoreDb,
  inboxId: string,
  messageId: string,
  nowMs: number,
): MailThreadMessage | undefined {
  const message = queryMailThreadMessage(store.db, inboxId, messageId, nowMs);
  return message && withReplyTargets(store, message);
}

/** Returns the message with this id, or the newest one when none was asked for. */
export function findThreadMessage(
  messages: ReadonlyArray<MailThreadMessage> = [],
  itemId: string | undefined,
): MailThreadMessage {
  const message = itemId === undefined ? messages.at(-1) : findShownMessage(messages, itemId);
  if (message === undefined) throw new Error("This message is no longer available");
  return message;
}

interface KnownMessage {
  readonly messageId: string;
  readonly subject: string;
}

/** What the store or Apple Mail's index knows of a message whose file is not on this Mac. */
function readKnownMessage(store: StoreDb, itemId: string): KnownMessage | undefined {
  const stored = sqlGet<KnownMessage>(
    store.db,
    `SELECT global_key AS messageId, subject FROM items WHERE id = ?`,
    rowIdOfShownMessage(itemId),
  );
  if (stored !== undefined) return stored;
  const listed = readShownFolderMessage(itemId);
  return listed && { messageId: listed.rfcMessageId, subject: listed.subject };
}

/** Reads the subject and `Message-ID` chain a reply to `itemId` has to carry. */
export function queryReplyThreading(
  store: StoreDb,
  itemId: string,
  fallbackSubject: string,
): ReplyThreading {
  const headers = readMessageHeaders(store, itemId);
  const known = headers.size === 0 ? readKnownMessage(store, itemId) : undefined;
  const messageId = (headers.get("message-id") ?? known?.messageId ?? "").match(MESSAGE_ID_RE)?.[0];
  const inReplyTo =
    messageId !== undefined && !LOCAL_MESSAGE_ID_RE.test(messageId) ? messageId : undefined;
  const chain = headers.get("references") ?? headers.get("in-reply-to") ?? "";
  const references = new Set(chain.match(MESSAGE_ID_RE) ?? []);
  if (inReplyTo !== undefined) references.add(inReplyTo);
  return {
    subject: decodeMimeHeaderWord(headers.get("subject") ?? known?.subject ?? fallbackSubject),
    inReplyTo,
    references: [...references].join(" "),
  };
}
