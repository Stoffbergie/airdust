import { hasTable, sqlAll } from "../../../store/queryRows.ts";
import {
  BACKGROUND_LOCK_WAIT_MS,
  findEnvelopeIndex,
  readMailboxCatalog,
  sentAtMsOf,
  withEnvelopeIndex,
} from "../sync/envelopeReader.ts";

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
