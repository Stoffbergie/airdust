import type { DatabaseSync } from "node:sqlite";

import { hasTable, sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { CatalogMailbox } from "./mailboxCatalog.ts";

/** How many messages of an account are looked through before looking up a label another way. */
const FURTHEST_BACK = 20_000;

interface DatedRow {
  readonly rowId: number;
  readonly receivedAt: number;
}

/** Takes everything for a negative limit, like SQLite. */
function takeNewest(rows: ReadonlyArray<DatedRow>, limit: number): Array<DatedRow> {
  const newest = rows.toSorted((a, b) => b.receivedAt - a.receivedAt || a.rowId - b.rowId);
  return limit < 0 ? newest : newest.slice(0, limit);
}

/**
 * Finds the newest with a Gmail label by going back in time through all mail of the account.
 * Nothing when so few have the label, or so long ago, that looking up those is less work.
 */
function findNewestLabelled(
  db: DatabaseSync,
  label: CatalogMailbox,
  mailboxes: ReadonlyArray<CatalogMailbox>,
  limit: number,
): Array<DatedRow> | undefined {
  const allMail = mailboxes.find(
    ({ accountId, role }) => accountId === label.accountId && role === "archive",
  );
  if (allMail === undefined) return undefined;
  const furthest = sqlGet<{ readonly receivedAt: number }>(
    db,
    `SELECT date_received AS receivedAt FROM messages WHERE mailbox = ?1
     ORDER BY date_received DESC
     LIMIT 1 OFFSET (SELECT min(count(*) / 2, ${String(FURTHEST_BACK)}) FROM labels WHERE mailbox_id = ?2)`,
    allMail.rowId,
    label.rowId,
  );
  if (furthest === undefined) return undefined;
  const readSince = (holders: string, receivedAt: number) =>
    sqlAll<DatedRow>(
      db,
      `SELECT m.ROWID AS rowId, m.date_received AS receivedAt FROM messages m
       WHERE m.mailbox IN (${holders})
         AND m.date_received >= ?
         AND EXISTS (SELECT 1 FROM labels l WHERE l.message_id = m.ROWID AND l.mailbox_id = ?)
         AND m.deleted = 0
       ORDER BY m.date_received DESC, m.ROWID LIMIT ?`,
      receivedAt,
      label.rowId,
      limit,
    );
  const found = readSince(String(allMail.rowId), furthest.receivedAt);
  const oldest = found[limit - 1];
  if (oldest === undefined) return undefined;
  const elsewhere = mailboxes.filter(({ accountId }) => accountId !== label.accountId);
  const skipped = [allMail, ...elsewhere].map(({ rowId }) => rowId).join(",");
  const others = `SELECT ROWID FROM mailboxes WHERE ROWID NOT IN (${skipped})`;
  return takeNewest([...found, ...readSince(others, oldest.receivedAt)], limit);
}

function lookUpLabelled(db: DatabaseSync, label: CatalogMailbox, limit: number): Array<DatedRow> {
  return sqlAll<DatedRow>(
    db,
    `SELECT m.ROWID AS rowId, m.date_received AS receivedAt
     FROM labels l JOIN messages m ON m.ROWID = l.message_id
     WHERE m.deleted = 0 AND l.mailbox_id = ?
     ORDER BY receivedAt DESC, rowId LIMIT ?`,
    label.rowId,
    limit,
  );
}

/** Takes the newest of each mailbox first, which its index has in order. */
export function readNewestRowIds(
  db: DatabaseSync,
  wanted: ReadonlyArray<CatalogMailbox>,
  mailboxes: ReadonlyArray<CatalogMailbox>,
  limit: number,
): Array<number> {
  const located = sqlAll<DatedRow>(
    db,
    `SELECT m.ROWID AS rowId, m.date_received AS receivedAt
     FROM mailboxes mb JOIN messages m ON m.ROWID IN (
       SELECT ROWID FROM messages WHERE mailbox = mb.ROWID AND deleted = 0
       ORDER BY date_received DESC LIMIT ?)
     WHERE mb.ROWID IN (${wanted.map(({ rowId }) => rowId).join(",")})`,
    limit,
  );
  const labels = hasTable(db, "labels") ? wanted : [];
  const labelled = labels.flatMap(
    (label) => findNewestLabelled(db, label, mailboxes, limit) ?? lookUpLabelled(db, label, limit),
  );
  const byRowId = new Map([...located, ...labelled].map((row) => [row.rowId, row]));
  return takeNewest([...byRowId.values()], limit).map(({ rowId }) => rowId);
}

/**
 * Says the same as long as nothing changed about these messages and no other came in. Takes a
 * fraction of the time that reading them takes, for the many times Apple Mail writes to its index
 * without news.
 */
export function glanceAtMail(db: DatabaseSync, rowIds: ReadonlyArray<number>): string {
  const labels = hasTable(db, "labels")
    ? `(SELECT group_concat(mailbox_id) FROM labels WHERE message_id = m.ROWID)`
    : "''";
  const messages = sqlAll(
    db,
    `SELECT group_concat(concat_ws(' ', m.ROWID, m.mailbox, m.conversation_id, m.global_message_id,
       m.sender, m.subject, m.summary, m.date_received, m.read, m.flagged, m.deleted, ${labels}))
     FROM json_each(?) part CROSS JOIN messages m ON m.ROWID = part.value`,
    JSON.stringify(rowIds),
  );
  const newest = sqlAll(db, `SELECT max(ROWID) FROM messages`);
  return JSON.stringify([newest, messages]);
}
