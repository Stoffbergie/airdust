import { sqlAll } from "../../store/queryRows.ts";
import {
  findEnvelopeIndex,
  isShownMail,
  readMailboxCatalog,
  withEnvelopeIndex,
} from "./envelopeReader.ts";
import { decodeMimeHeaderWord } from "./mailSyncHelpers.ts";

/** What mail programs put before the subject they answer or forward, like `Re:`. */
const SUBJECT_PREFIXES = /^(?:\s*(?:re|fwd?|aw|wg|antw|sv|vs|tr|rv)\s*:)+\s*/i;

/** Which mail counts: from one of these people, in one of these accounts, come in after a moment. */
interface LaterMail {
  readonly accountIds: ReadonlyArray<string>;
  readonly addresses: ReadonlyArray<string>;
  readonly afterMs: number;
}

function readBareSubject(subject: string): string {
  return decodeMimeHeaderWord(subject).trim().replace(SUBJECT_PREFIXES, "").toLowerCase();
}

/**
 * Whether there is a later mail with this subject. It can be in a conversation of its own, as not
 * every mail program says what it answers. False as well when Apple Mail's index cannot tell.
 */
export function hasLaterMail(
  subject: string,
  { accountIds, addresses, afterMs }: LaterMail,
): boolean {
  const wanted = readBareSubject(subject);
  if (wanted === "") return false;
  try {
    const found = findEnvelopeIndex();
    if (found === undefined) return false;
    const later = withEnvelopeIndex(found.indexPath, (db) => {
      const mailboxes = readMailboxCatalog(db).filter(({ accountId }) =>
        accountIds.includes(accountId),
      );
      return sqlAll<{ readonly subject: string }>(
        db,
        `SELECT DISTINCT s.subject FROM addresses a JOIN messages m ON m.sender = a.ROWID
         JOIN subjects s ON s.ROWID = m.subject
         WHERE lower(trim(a.address)) IN (SELECT value FROM json_each(?))
           AND s.subject IS NOT NULL
           AND m.date_received * iif(m.date_received > 1e11, 1, 1000) > ? AND ${isShownMail(db, mailboxes)}`,
        JSON.stringify(addresses),
        afterMs,
      );
    });
    return later.some((mail) => readBareSubject(mail.subject) === wanted);
  } catch {
    return false;
  }
}
