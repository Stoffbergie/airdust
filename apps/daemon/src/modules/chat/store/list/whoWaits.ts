import type { DatabaseSync } from "node:sqlite";

import type { MailThreadMessage } from "@airdust/contracts";
import { isUnreadAddress } from "@airdust/shared/mail/automaticMail";
import { repeatsOtherMail } from "@airdust/shared/mail/mailHistory";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { getMailReader } from "../../../appModules.ts";
import { shownMessageId, type StoredMailIdentity } from "../../../mail/store/mailIdentity.ts";
import { queryOwnMailAddresses } from "../../../mail/store/ownMail.ts";
import { readConversation } from "../../../outbox/alreadyAnswered.ts";
import { isFormForMe } from "../../../outbox/mail/mailParties.ts";
import {
  asksForAnswer,
  queryReplyTargets,
  readListKind,
} from "../../../outbox/mail/replyContext.ts";
import { INBOX_PEER_COLUMNS_SQL } from "../../../presence/store/peoplePresence.ts";
import { FROM_APP_FLAG } from "../messages/chatAuthorId.ts";
import { isClosingMessage } from "./closingMessage.ts";
import { IS_GROUP_SQL } from "./groupChat.ts";
import { DELETED_FLAG, MENTION_FLAG } from "./shownInChannel.ts";

/** An open row of the inbox, with what tells whether somebody waits for an answer to it. */
export interface OpenInboxRow {
  readonly id: string;
  readonly kind: string;
  readonly accountId: string;
  readonly threadId: string;
  /** The id its message is opened by. */
  readonly messageId: string;
  readonly senderEmail: string;
  readonly isOwn: boolean;
  /** What makes a chat message one for the person, or nothing when it is for a whole group. */
  readonly forMe: ForMe | undefined;
  readonly isFromBot: boolean;
  /**
   * Whether something of the person went out after it, in the same chat or as an answer to it. A
   * reaction of theirs is an answer too.
   */
  readonly wasAnsweredInChat: boolean;
  /** What its sender wrote since the person last did, or only its own text for a mail. */
  readonly unanswered: ReadonlyArray<string>;
  /** Who else answered it in its thread. */
  readonly answeredBy: ReadonlyArray<string>;
}

type ForMe = "mentions you" | "answers you" | "direct message";

/** Why somebody waits for the person. */
export type WaitReason = ForMe | "mail to you" | "invitation";

function hasOwnReactionSql(message: string): string {
  return `EXISTS (SELECT 1 FROM json_each(${message}.reactions_json) reaction
    WHERE reaction.value ->> '$.meReacted')`;
}

const FOR_ME_SQL = `CASE
  WHEN (it.flags_mask & ${String(MENTION_FLAG)}) != 0 THEN 'mentions you'
  WHEN EXISTS (SELECT 1 FROM items first
    WHERE first.id = IFNULL(it.answers_item_id, it.parent_item_id) AND (first.flags_mask & 8) != 0) THEN 'answers you'
  WHEN c.kind = 'dm' AND NOT ${IS_GROUP_SQL} THEN 'direct message' END`;
/** Leaves out what is not sent, or not yet. */
export const IS_SENT_SQL = `NOT EXISTS (SELECT 1 FROM outbox
  WHERE op_id = own.id AND state <> 'confirmed')`;
const MAX_UNANSWERED = 10;
/** A question stays one when its sender adds a thank you, so what came before counts as well. */
const UNANSWERED_SQL = `(SELECT json_group_array(snippet) FROM (
  SELECT said.snippet FROM items said
  WHERE said.container_id = i.channel_id AND said.sender_subject_id = it.sender_subject_id
    AND (c.kind = 'dm' OR said.id = it.id OR said.parent_item_id = it.parent_item_id)
    AND said.created_at <= it.created_at
    AND said.created_at > IFNULL((SELECT max(own.created_at) FROM items own
      WHERE own.container_id = i.channel_id
        AND (c.kind = 'dm' OR own.parent_item_id = it.parent_item_id)
        AND own.created_at < it.created_at AND ${IS_SENT_SQL}
        AND ((own.flags_mask & 8) != 0 OR ${hasOwnReactionSql("own")})), 0)
  ORDER BY said.created_at DESC LIMIT ${String(MAX_UNANSWERED)}))`;
/** Who answered goes by the message that is quoted, or else by the thread. */
const ANSWERED_BY_SQL = `(SELECT json_group_array(DISTINCT other.sender_name) FROM items other
  WHERE other.container_id = it.container_id AND (other.answers_item_id = it.id OR (other.answers_item_id IS NULL
      AND other.parent_item_id IN (it.id, it.parent_item_id)))
    AND other.created_at > it.created_at
    AND (other.flags_mask & ${String(DELETED_FLAG | 8)}) = 0 AND other.sender_subject_id <> it.sender_subject_id)`;

interface StoredInboxRow extends StoredMailIdentity {
  readonly id: string;
  readonly kind: string;
  readonly thread_id: string;
  readonly target_id: string;
  readonly is_self: number;
  readonly for_me: ForMe | null;
  readonly peer_is_bot: number;
  readonly is_from_app: number;
  readonly was_answered: number;
  readonly snippet: string;
  readonly unanswered: string;
  readonly answered_by: string;
}

/** Reads those facts of rows of the inbox. */
export function readOpenInboxRows(
  db: DatabaseSync,
  ids: ReadonlyArray<string>,
): ReadonlyMap<string, OpenInboxRow> {
  const ownAddresses = queryOwnMailAddresses(db);
  const rows = sqlAll<StoredInboxRow>(
    db,
    `SELECT i.id, i.kind, i.account_id, i.thread_id, i.target_id,
            IFNULL(it.external_id, '') AS external_id, IFNULL(it.global_key, '') AS global_key,
            IFNULL(it.created_at, 0) AS created_at, IFNULL(it.sender_email, '') AS sender_email,
            IFNULL(it.flags_mask & 8, 0) != 0 AS is_self, ${INBOX_PEER_COLUMNS_SQL},
            ${FOR_ME_SQL} AS for_me, i.snippet, ${UNANSWERED_SQL} AS unanswered,
            ${ANSWERED_BY_SQL} AS answered_by,
            (it.flags_mask & ${String(FROM_APP_FLAG)}) != 0 AS is_from_app,
            ${hasOwnReactionSql("it")} OR EXISTS (SELECT 1 FROM items own
              WHERE own.container_id = i.channel_id AND own.created_at > i.arrived_at
                AND (own.flags_mask & 8) != 0
                AND (c.kind = 'dm' OR own.parent_item_id IN (it.id, it.parent_item_id))
                AND ${IS_SENT_SQL}) AS was_answered
     FROM inbox_items i LEFT JOIN items it ON it.id = i.target_id AND it.account_id = i.account_id
     LEFT JOIN containers c ON c.id = i.channel_id
     WHERE i.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        kind: row.kind,
        accountId: row.account_id,
        threadId: row.thread_id,
        messageId: shownMessageId({ ...row, id: row.target_id }),
        senderEmail: row.sender_email,
        isOwn: row.is_self === 1 || ownAddresses.has(row.sender_email.toLowerCase()),
        forMe: row.for_me ?? undefined,
        isFromBot: row.peer_is_bot === 1 || row.is_from_app === 1,
        wasAnsweredInChat: row.was_answered === 1,
        unanswered:
          row.kind === "channel"
            ? parseJsonSafe<ReadonlyArray<string>>(row.unanswered, [])
            : [row.snippet],
        answeredBy: parseJsonSafe<ReadonlyArray<string>>(row.answered_by, []),
      },
    ]),
  );
}

/** What makes a chat message one for the person, unless a program wrote it. */
export function readForMe(
  db: DatabaseSync,
  messageId: string,
): { readonly reason: ForMe; readonly accountId: string } | undefined {
  const row = sqlGet<{ readonly reason: ForMe | null; readonly accountId: string }>(
    db,
    `SELECT ${FOR_ME_SQL} AS reason, it.account_id AS accountId
     FROM items it JOIN containers c ON c.id = it.container_id
     WHERE it.id = ? AND (it.flags_mask & ${String(FROM_APP_FLAG)}) = 0 AND NOT EXISTS (
       SELECT 1 FROM chat_people p WHERE p.account_id = it.account_id
         AND p.person_key = lower(it.sender_subject_id) AND p.is_bot = 1)`,
    messageId,
  );
  return row?.reason ? { reason: row.reason, accountId: row.accountId } : undefined;
}

/** Whether a mail that names no list is still one that people get until they unsubscribe. */
function isSubscription(
  { bodyHtml = "", bodyParagraphs }: MailThreadMessage,
  subject: string,
): boolean {
  return (
    getMailReader().threads.hasUnsubscribeLink(bodyHtml) &&
    !repeatsOtherMail(bodyParagraphs.join("\n"), subject)
  );
}

/** When to look from, and what was looked up before for more than one entry. */
export interface WaitLookup {
  readonly nowMs: number;
  readonly copies?: Parameters<typeof readConversation>[2];
}

/** Whether the last mail of a conversation is from somebody who reads an answer to it. */
function doesMailWait(store: StoreDb, row: OpenInboxRow, lookup: WaitLookup): boolean {
  const { nowMs, copies } = lookup;
  if (isUnreadAddress(row.senderEmail) && !asksForAnswer(store, row.messageId)) return false;
  const mails = getMailReader().threads.listEntries({ db: store.db, nowMs }, row);
  const last = mails.at(-1);
  if (last === undefined) return false;
  const isAnswer = mails.some(({ author }) => author !== "someone-else");
  const list = readListKind(store, last.id);
  if (!isAnswer && list === "news") return false;
  const message = last.read(true);
  if (!isAnswer && list === undefined && isSubscription(message, last.subject)) return false;
  const ownAddresses = queryOwnMailAddresses(store.db);
  if (last.author !== "someone-else" && !isFormForMe(last, ownAddresses)) return false;
  if (queryReplyTargets(store, message)?.isSendOnly !== false) return false;
  const everywhere = readConversation(store, { ...row, answeredItemId: last.id }, copies);
  return !everywhere.some(
    ({ dateReceivedMs, senderEmail }) =>
      dateReceivedMs > last.createdAt && ownAddresses.has(senderEmail.toLowerCase()),
  );
}

/**
 * Says why somebody waits for the person to answer what is in the inbox: an invitation, a chat
 * message for them that they wrote nothing after, or a mail that is the last of its conversation.
 * What a program sent, as the reply box tells it, or everyone who subscribed got, waits for nobody,
 * and neither does a last word such as a thank you.
 */
export function findWaitReason(
  store: StoreDb,
  row: OpenInboxRow,
  lookup: WaitLookup,
): WaitReason | undefined {
  if (row.kind === "calendar") return "invitation";
  if (row.unanswered.length > 0 && row.unanswered.every(isClosingMessage)) return undefined;
  if (row.kind === "mail") return doesMailWait(store, row, lookup) ? "mail to you" : undefined;
  if (row.kind !== "channel" || row.isOwn || row.isFromBot || row.wasAnsweredInChat) {
    return undefined;
  }
  return row.forMe;
}
