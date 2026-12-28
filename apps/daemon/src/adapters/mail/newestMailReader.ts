import type { DatabaseSync } from "node:sqlite";

import { hasTable, sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { CatalogMailbox } from "./mailboxCatalog.ts";

interface DatedRow {
  readonly rowId: number;
  readonly receivedAt: number;
}

function takeNewest(rows: ReadonlyArray<DatedRow>, limit: number): Array<DatedRow> {
  return rows.toSorted((a, b) => b.receivedAt - a.receivedAt || a.rowId - b.rowId).slice(0, limit);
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
  const owned = mailboxes.filter(({ accountId }) => accountId === label.accountId);
  const allMail = owned.find(({ role }) => role === "archive");
  if (allMail === undefined) return undefined;
  const furthest = sqlGet<{ readonly receivedAt: number }>(
    db,
    `SELECT date_received AS receivedAt FROM messages WHERE mailbox = ?1
     ORDER BY date_received DESC
     LIMIT 1 OFFSET (SELECT count(*) / 2 FROM labels WHERE mailbox_id = ?2)`,
    allMail.rowId,
    label.rowId,
  );
  if (furthest === undefined) return undefined;
  const readSince = (holders: ReadonlyArray<CatalogMailbox>, receivedAt: number) =>
    sqlAll<DatedRow>(
      db,
      `SELECT m.ROWID AS rowId, m.date_received AS receivedAt FROM messages m
       WHERE m.mailbox IN (${holders.map(({ rowId }) => rowId).join(",")})
         AND m.date_received >= ?
         AND EXISTS (SELECT 1 FROM labels l WHERE l.message_id = m.ROWID AND l.mailbox_id = ?)
         AND m.deleted = 0
       ORDER BY m.date_received DESC, m.ROWID LIMIT ?`,
      receivedAt,
      label.rowId,
      limit,
    );
  const found = readSince([allMail], furthest.receivedAt);
  const oldest = found[limit - 1];
  if (oldest === undefined) return undefined;
  const others = owned.filter((mailbox) => mailbox !== allMail);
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
