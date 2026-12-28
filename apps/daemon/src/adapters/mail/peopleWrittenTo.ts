import { hasTable, sqlGet } from "../../store/queryRows.ts";
import {
  findEnvelopeIndex,
  isInMailboxes,
  isShownMail,
  readMailboxCatalog,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { messageIdForms } from "./mailIdentity.ts";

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
