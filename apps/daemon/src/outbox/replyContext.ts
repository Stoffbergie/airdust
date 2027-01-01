import type { MailReplyTargets, MailThreadDetail, MailThreadMessage } from "@airdust/contracts";
import { isSentByMachine, isUnreadAddress } from "@airdust/shared/automaticMail";
import { KnownFailure } from "@airdust/shared/knownFailure";
import {
  formatMailAddresses,
  type MailAddress,
  withoutAddresses,
} from "@airdust/shared/mailAddresses";
import { findShownMessage, rowIdOfShownMessage } from "@airdust/shared/mailMessageId";

import { readShownMessage } from "../adapters/mail/attachmentReader.ts";
import {
  type AuthoredMailThread,
  queryMailThreadDetail,
  queryMailThreadMessages,
} from "../adapters/mail/MailDetailQuery.ts";
import { readShownFolderMessage } from "../adapters/mail/mailFolderEnvelope.ts";
import { decodeMimeHeaderWord } from "../adapters/mail/mailSyncHelpers.ts";
import type { AuthoredMailMessage } from "../adapters/mail/MailThreadMessages.ts";
import { shareEnvelopeIndex } from "../adapters/mail/sharedEnvelopeIndex.ts";
import { type MailAuthor, queryOwnMailAddresses } from "../store/ownMail.ts";
import { readOwnPictureUrl } from "../store/personPictures.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { findAskedFor, type MailParties, namesAddress, readMailParties } from "./mailParties.ts";

const LOCAL_MESSAGE_ID_RE = /@airdust\.local>$/i;
const MESSAGE_ID_RE = /<[^<>\s]+>/g;
const LOOSE_MESSAGE_ID_RE = /^<?\s*([^<>\s]+@[^<>\s]+)\s*>?$/;

/** Subject and threading headers of the message being answered. */
export interface ReplyThreading {
  readonly subject: string;
  readonly inReplyTo?: string | undefined;
  readonly references: string;
}

function readMessageHeaders(store: StoreDb, itemId: string): ReadonlyMap<string, string> {
  return readShownMessage(store, itemId)?.headers ?? new Map();
}

/** Whether a mail asks to answer it at a certain address, and did not go to a list as news does. */
export function asksForAnswer(store: StoreDb, itemId: string): boolean {
  const headers = readMessageHeaders(store, itemId);
  const isToList = headers.has("list-unsubscribe") || headers.has("list-id");
  return headers.has("reply-to") && !isToList;
}

/** Which list a mail says it went to: news for all who subscribed, or one where people write. */
export function readListKind(store: StoreDb, itemId: string): "news" | "discussion" | undefined {
  const headers = readMessageHeaders(store, itemId);
  const canPost = !/^\s*(?:NO\b|$)/i.test(headers.get("list-post") ?? "");
  if (canPost) return "discussion";
  return headers.has("list-unsubscribe") ? "news" : undefined;
}

/** Whether a mail is complete enough to say who asks for the answer to it. */
export function canReadHeaders(store: StoreDb, itemId: string): boolean {
  return readMessageHeaders(store, itemId).size > 0;
}

/**
 * Who a reply goes to. A Reply-To naming someone else wins, also on a website form sent in my name,
 * but not on a mail I wrote to other people. My own mail is followed up with the people it went to.
 * Between accounts of mine it goes to the other account, and so does a mail from one that names
 * none of the addresses I am known by, because the address in it may be mine too. Reply all always
 * includes that other account.
 */
function resolveReply(
  parties: MailParties,
  own: ReadonlyArray<string>,
  author: MailAuthor,
): Array<MailAddress> {
  const { sender, to, cc } = parties;
  const askedFor = findAskedFor(parties, own, author);
  if (askedFor.length > 0) return askedFor;
  const otherPeople = withoutAddresses(to, own);
  if (author === "sent" || author === "this-account") {
    const choices = [
      otherPeople,
      withoutAddresses(cc, own),
      withoutAddresses(to, [sender.address]),
    ];
    return choices.find((people) => people.length > 0) ?? [sender];
  }
  const receivers = withoutAddresses([...to, ...cc], [sender.address]);
  const namesMe = own.some((address) => namesAddress(receivers, address));
  const isToOthersAndMe = author === "other-account" && namesMe && otherPeople.length > 0;
  return isToOthersAndMe ? otherPeople : [sender];
}

function resolveReplyTargets(
  parties: MailParties,
  accountAddresses: ReadonlySet<string>,
  author: MailAuthor,
  isByMachine: boolean,
): Omit<MailReplyTargets, "subject"> {
  const { sender, to, cc } = parties;
  const isSenderMe = author === "sent" && !namesAddress([...to, ...cc], sender.address);
  const own = isSenderMe ? [...accountAddresses, sender.address] : [...accountAddresses];
  const reply = resolveReply(parties, own, author);
  const isAsked = findAskedFor(parties, own, author).length > 0;
  const otherAccount = author === "other-account" && !isAsked ? [sender] : [];
  const allTo = withoutAddresses([...reply, ...withoutAddresses(to, own), ...otherAccount], []);
  const allCc = withoutAddresses(cc, [...own, ...allTo.map((entry) => entry.address)]);
  return {
    reply: formatMailAddresses(reply),
    replyAllTo: formatMailAddresses(allTo),
    replyAllCc: formatMailAddresses(allCc),
    replyAllCount: allTo.length + allCc.length,
    isSendOnly: reply.every(
      ({ address }) => isUnreadAddress(address) || (isByMachine && namesAddress([sender], address)),
    ),
  };
}

/** Works out who a reply to this message goes to, from its own headers. */
export function queryReplyTargets(
  store: StoreDb,
  message: AuthoredMailMessage,
  fallbackSubject = "",
): MailReplyTargets | undefined {
  const headers = readMessageHeaders(store, message.id);
  const parties = readMailParties(headers, message.senderEmail);
  if (parties === undefined) return undefined;
  const targets = resolveReplyTargets(
    parties,
    queryOwnMailAddresses(store.db),
    message.author,
    isSentByMachine(headers),
  );
  const { subject } = readThreading(store, message.id, headers, fallbackSubject);
  return {
    ...targets,
    subject: toReplySubject(subject),
    isSenderOnly: headers.size === 0 && message.isPartial,
  };
}

/** Shows the person themselves on their own mail, and not the icon of its domain. */
function findFace(store: StoreDb, message: AuthoredMailMessage): string | undefined {
  if (!message.isOwn) return message.avatarUrl;
  return message.avatarUrl ?? readOwnPictureUrl(store.db, message.senderEmail);
}

function withReplyTargets(
  store: StoreDb,
  message: AuthoredMailMessage,
  fallbackSubject = "",
): MailThreadMessage {
  const { author: _author, ...known } = message;
  const shown = { ...known, avatarUrl: findFace(store, message) };
  if (message.isDeferred === true) return shown;
  return { ...shown, replyTargets: queryReplyTargets(store, message, fallbackSubject) };
}

/** Loads a mail thread with the recipients of a reply to each message that carries its body. */
export function queryMailThreadWithReplyTargets(
  store: StoreDb,
  inboxId: string,
  nowMs: number,
): MailThreadDetail | undefined {
  return shareEnvelopeIndex(() => {
    const detail = queryMailThreadDetail(store.db, inboxId, nowMs);
    if (detail === undefined) return undefined;
    const messages = detail.messages.map((message) =>
      withReplyTargets(store, message, detail.subject),
    );
    return { ...detail, messages };
  });
}

/** Loads messages the thread left out, with the recipients of a reply to each. */
export function queryMailMessagesWithReplyTargets(
  store: StoreDb,
  inboxId: string,
  messageIds: ReadonlySet<string>,
  nowMs: number,
): Array<MailThreadMessage> {
  return queryMailThreadMessages(store.db, inboxId, messageIds, nowMs).map((message) =>
    withReplyTargets(store, message),
  );
}

/** Returns the message with this id, or the one to answer when none was asked for. */
export function findThreadMessage(
  detail: AuthoredMailThread | undefined,
  itemId: string | undefined,
): AuthoredMailMessage {
  const wantedId = itemId ?? detail?.messageToAnswerId ?? "";
  const message = findShownMessage(detail?.messages ?? [], wantedId);
  if (message === undefined) throw new KnownFailure("This message is no longer available");
  return message;
}

interface KnownMessage {
  readonly messageId: string;
  readonly subject: string;
}

/** What the store or Apple Mail's index knows of a message whose file does not say it. */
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

/** Prefixes `Re:` unless the subject already carries it. */
export function toReplySubject(subject: string): string {
  return /^re:/i.test(subject) ? subject : `Re: ${subject}`;
}

/** Reads the subject and `Message-ID` chain a reply to `itemId` has to carry. */
export function queryReplyThreading(
  store: StoreDb,
  itemId: string,
  fallbackSubject: string,
): ReplyThreading {
  return readThreading(store, itemId, readMessageHeaders(store, itemId), fallbackSubject);
}

function readInReplyTo(
  written: string | undefined,
  known: KnownMessage | undefined,
): string | undefined {
  const ownId = (written || known?.messageId || "").replace(LOOSE_MESSAGE_ID_RE, "<$1>");
  const messageId = ownId.match(MESSAGE_ID_RE)?.[0];
  return messageId !== undefined && !LOCAL_MESSAGE_ID_RE.test(messageId) ? messageId : undefined;
}

function readThreading(
  store: StoreDb,
  itemId: string,
  headers: ReadonlyMap<string, string>,
  fallbackSubject: string,
): ReplyThreading {
  const written = headers.get("message-id")?.trim();
  const headerSubject = headers.get("subject");
  const known =
    written && headerSubject !== undefined ? undefined : readKnownMessage(store, itemId);
  const inReplyTo = readInReplyTo(written, known);
  const chain = headers.get("references") ?? headers.get("in-reply-to") ?? "";
  const references = new Set(chain.match(MESSAGE_ID_RE) ?? []);
  if (inReplyTo !== undefined) references.add(inReplyTo);
  return {
    subject: decodeMimeHeaderWord(headerSubject ?? known?.subject ?? fallbackSubject),
    inReplyTo,
    references: [...references].join(" "),
  };
}
