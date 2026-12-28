import type { DatabaseSync } from "node:sqlite";

import { isUnreadAddress } from "@airdust/shared/automaticMail";

import { isFormForMe } from "../outbox/mailParties.ts";
import { queryReplyTargets } from "../outbox/replyContext.ts";
import { listThreadEntries } from "./MailThreadMessages.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { INBOX_PEER_COLUMNS_SQL } from "./peoplePresence.ts";
import { sqlAll } from "./queryRows.ts";
import { MENTION_FLAG } from "./shownInChannel.ts";
import type { StoreDb } from "./StoreDb.ts";

/** An open row of the inbox, with what tells whether somebody waits for an answer to it. */
export interface OpenInboxRow {
  readonly id: string;
  readonly kind: string;
  readonly accountId: string;
  readonly threadId: string;
  readonly senderEmail: string;
  readonly isOwn: boolean;
  /** A message in a chat between people, or one that names the person. */
  readonly isForMe: boolean;
  readonly isFromBot: boolean;
  /** Whether the person wrote in the same chat or thread after it. */
  readonly wasAnsweredInChat: boolean;
}

/** Reads those facts of rows of the inbox. */
export function readOpenInboxRows(
  db: DatabaseSync,
  ids: ReadonlyArray<string>,
): ReadonlyMap<string, OpenInboxRow> {
  const ownAddresses = queryOwnMailAddresses(db);
  const rows = sqlAll<{
    readonly id: string;
    readonly kind: string;
    readonly account_id: string;
    readonly thread_id: string;
    readonly sender_email: string;
    readonly is_self: number;
    readonly is_for_me: number;
    readonly peer_is_bot: number;
    readonly was_answered: number;
  }>(
    db,
    `SELECT i.id, i.kind, i.account_id, i.thread_id, IFNULL(it.sender_email, '') AS sender_email,
            IFNULL(it.flags_mask & 8, 0) != 0 AS is_self, ${INBOX_PEER_COLUMNS_SQL},
            c.kind = 'dm' OR (it.flags_mask & ${String(MENTION_FLAG)}) != 0 AS is_for_me,
            EXISTS (SELECT 1 FROM items own
              WHERE own.container_id = i.channel_id AND own.created_at > i.arrived_at
                AND (own.flags_mask & 8) != 0
                AND (c.kind = 'dm' OR own.parent_item_id IS it.parent_item_id
                  OR own.parent_item_id = it.id)) AS was_answered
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
        senderEmail: row.sender_email,
        isOwn: row.is_self === 1 || ownAddresses.has(row.sender_email.toLowerCase()),
        isForMe: row.is_for_me === 1,
        isFromBot: row.peer_is_bot === 1,
        wasAnsweredInChat: row.was_answered === 1,
      },
    ]),
  );
}

/** Whether the last mail of a conversation is from somebody who reads an answer to it. */
function doesMailWait(store: StoreDb, row: OpenInboxRow, nowMs: number): boolean {
  if (isUnreadAddress(row.senderEmail)) return false;
  const last = listThreadEntries({ db: store.db, nowMs }, row).at(-1);
  if (last === undefined) return false;
  const isFromSomeoneElse =
    last.author === "someone-else" || isFormForMe(last, queryOwnMailAddresses(store.db));
  if (!isFromSomeoneElse) return false;
  return queryReplyTargets(store, last.read(true))?.isSendOnly === false;
}

/**
 * Whether somebody waits for the person to answer what is in the inbox: an invitation, a chat
 * message for them that they wrote nothing after, or a mail that is the last of its conversation.
 * What a program sent, as the reply box tells it, waits for nobody.
 */
export function doesSomebodyWait(store: StoreDb, row: OpenInboxRow, nowMs: number): boolean {
  if (row.kind === "calendar") return true;
  if (row.kind === "mail") return doesMailWait(store, row, nowMs);
  if (row.kind !== "channel" || row.isOwn || row.isFromBot) return false;
  return row.isForMe && !row.wasAnsweredInChat;
}
