import type { DatabaseSync } from "node:sqlite";

import { hasTable, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { isInMailboxes, readMailboxCatalog } from "../sync/envelopeReader.ts";
import { readInParts } from "./readInParts.ts";

/** What Apple Mail keeps for some messages, by their number there. */
export type MessageStates = ReadonlyMap<number, string>;

/**
 * Says the same of a message for as long as nothing changes about it. It takes the numbers Apple
 * Mail keeps without looking up the texts, which it stores under a new number to change.
 */
export function* readMessageStates(
  db: DatabaseSync,
  rowIds: ReadonlyArray<number>,
): Generator<void, MessageStates> {
  const labels = hasTable(db, "labels")
    ? `(SELECT group_concat(mailbox_id) FROM labels WHERE message_id = m.ROWID)`
    : "NULL";
  const rows = yield* readInParts(
    rowIds.toSorted((a, b) => a - b),
    (part) =>
      sqlAll<{ readonly rowId: number; readonly state: string }>(
        db,
        `SELECT m.ROWID AS rowId, concat_ws(' ', m.mailbox, m.deleted, m.read, m.flagged, m.conversation_id,
                m.sender, m.subject, m.summary, m.date_received, m.global_message_id,
                mgd.message_id_header, ${labels}) AS state
         FROM json_each(?) part CROSS JOIN messages m ON m.ROWID = part.value
         LEFT JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id`,
        JSON.stringify(part),
      ),
  );
  return new Map(rows.map(({ rowId, state }) => [rowId, state]));
}

/** Whether every one of these messages is as it was. */
export function* areUnchanged(db: DatabaseSync, before: MessageStates): Generator<void, boolean> {
  const now = yield* readMessageStates(db, [...before.keys()]);
  return [...before].every(([rowId, state]) => now.get(rowId) === state);
}

/** Whether Apple Mail added a message to an inbox, or one that is awaited, after a given one. */
export function hasNewInboxMail(
  db: DatabaseSync,
  afterRowId: number,
  awaitedIds: ReadonlyArray<string>,
): boolean {
  const inboxes = readMailboxCatalog(db).filter(({ role }) => role === "inbox");
  const found = sqlGet(
    db,
    `SELECT 1 FROM messages m
     LEFT JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id
     WHERE m.ROWID > ? AND +m.deleted = 0
       AND (${isInMailboxes(db, inboxes)}
         OR mgd.message_id_header IN (SELECT value FROM json_each(?)))
     LIMIT 1`,
    afterRowId,
    JSON.stringify(awaitedIds),
  );
  return found !== undefined;
}
