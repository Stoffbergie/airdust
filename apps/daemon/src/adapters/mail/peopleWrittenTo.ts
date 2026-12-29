import { hasTable, sqlAll, sqlGet } from "../../store/queryRows.ts";
import {
  BACKGROUND_LOCK_WAIT_MS,
  findEnvelopeIndex,
  isInMailboxes,
  isShownMail,
  readMailboxCatalog,
  sentAtMsOf,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { messageIdForms } from "./mailIdentity.ts";

const MAX_RECENT_SENT_MAILS = 2000;

/** An address that a sent mail went to. */
interface SentTo {
  readonly name: string;
  readonly address: string;
  readonly sentAtMs: number;
}

/**
 * Lists the addresses that the newest sent mail of these accounts went to, each with when it last
 * did. Lists nobody when Apple Mail's index cannot tell.
 */
export function listPeopleWrittenTo(accountIds: ReadonlySet<string>): ReadonlyArray<SentTo> {
  try {
    const found = findEnvelopeIndex();
    if (found === undefined) return [];
    const read = (db: Parameters<typeof readMailboxCatalog>[0]): ReadonlyArray<SentTo> => {
      const sentMailboxes = readMailboxCatalog(db).filter(
        ({ accountId, role }) => role === "sent" && accountIds.has(accountId),
      );
      if (sentMailboxes.length === 0 || !hasTable(db, "recipients")) return [];
      const ids = sentMailboxes.map(({ rowId }) => rowId).join(",");
      const labelled = hasTable(db, "labels")
        ? `UNION SELECT message_id FROM labels WHERE mailbox_id IN (${ids})`
        : "";
      return sqlAll<SentTo>(
        db,
        `WITH sent AS (
           SELECT m.ROWID AS id, ${sentAtMsOf(db)} AS sent_at_ms FROM messages m
           WHERE m.deleted = 0 AND m.ROWID IN (
             SELECT ROWID FROM messages WHERE mailbox IN (${ids}) ${labelled})
           ORDER BY sent_at_ms DESC LIMIT ?
         )
         SELECT trim(a.address) AS address, coalesce(trim(a.comment), '') AS name,
                max(sent.sent_at_ms) AS sentAtMs
         FROM sent JOIN recipients r ON r.message = sent.id
         JOIN addresses a ON a.ROWID = r.address
         WHERE a.address LIKE '%_@_%' GROUP BY a.ROWID`,
        MAX_RECENT_SENT_MAILS,
      );
    };
    return withEnvelopeIndex(found.indexPath, read, BACKGROUND_LOCK_WAIT_MS);
  } catch {
    return [];
  }
}

/**
 * Whether the owner has written to an address from a mail account: whether a mail among its sent
 * mail went to it, other than the ones named. False as well when Apple Mail's index cannot tell.
 */
export function hasWrittenTo(
  accountId: string,
  address: string,
  exceptMessageIds: ReadonlyArray<string>,
): boolean {
  try {
    const found = findEnvelopeIndex();
    if (found === undefined) return false;
    return withEnvelopeIndex(found.indexPath, (db) => {
      const sentMailboxes = readMailboxCatalog(db).filter(
        (mailbox) => mailbox.accountId === accountId && mailbox.role === "sent",
      );
      if (sentMailboxes.length === 0 || !hasTable(db, "recipients")) return false;
      const sent = sqlGet(
        db,
        `SELECT 1 FROM addresses a
         JOIN recipients r ON r.address = a.ROWID
         JOIN messages m ON m.ROWID = r.message
         WHERE a.address = ? COLLATE NOCASE AND m.deleted = 0
           AND ${isInMailboxes(db, sentMailboxes)}
           AND m.global_message_id NOT IN (SELECT ROWID FROM message_global_data
             WHERE message_id_header IN (SELECT value FROM json_each(?))) LIMIT 1`,
        address.trim(),
        JSON.stringify(exceptMessageIds.flatMap(messageIdForms)),
      );
      return sent !== undefined;
    });
  } catch {
    return false;
  }
}

/**
 * Whether an address has written to a mail account: whether Apple Mail has a mail from it there,
 * outside trash and junk. False as well when its index cannot tell.
 */
export function hasMailFrom(accountId: string, address: string): boolean {
  try {
    const found = findEnvelopeIndex();
    if (found === undefined) return false;
    return withEnvelopeIndex(found.indexPath, (db) => {
      const catalog = readMailboxCatalog(db);
      const mailboxes = catalog.filter((mailbox) => mailbox.accountId === accountId);
      const received = sqlGet(
        db,
        `SELECT 1 FROM addresses a JOIN messages m ON m.sender = a.ROWID
         WHERE a.address = ? COLLATE NOCASE AND ${isInMailboxes(db, mailboxes)}
           AND ${isShownMail(db, catalog)} LIMIT 1`,
        address.trim(),
      );
      return received !== undefined;
    });
  } catch {
    return false;
  }
}
