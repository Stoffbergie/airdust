// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../store/queryRows.ts";
import {
  decodeUrlSegment,
  EXCLUDED_MAILBOX_PATTERN,
  GMAIL_ALL_MAIL_PATTERN,
} from "./envelopeReader.ts";

/** Full non-deleted and inbox-active message ROWID sets from Apple Mail's `Envelope Index`. */
export interface MailMembershipSets {
  readonly activeRowIds: ReadonlySet<string>;
  readonly inboxRowIds: ReadonlySet<string>;
}

/** Reads full non-deleted mail membership and current inbox membership across the entire index. */
export function readActiveMailMembership(indexPath: string): MailMembershipSets {
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 2000 });
  try {
    const hasLabels =
      db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'labels'`).get() !==
      undefined;
    const inboxLabeledIds = new Set<number>();
    if (hasLabels) {
      for (const r of sqlAll<{ readonly message_id: number }>(
        db,
        `SELECT DISTINCT l.message_id FROM labels l
         JOIN mailboxes mb ON mb.ROWID = l.mailbox_id
         WHERE lower(mb.url) LIKE '%/inbox%'`,
      )) {
        inboxLabeledIds.add(r.message_id);
      }
    }
    const activeRowIds = new Set<string>();
    const inboxRowIds = new Set<string>();
    const rows = sqlAll<{ readonly rowId: number; readonly mailboxUrl: string }>(
      db,
      `SELECT m.ROWID AS rowId, mb.url AS mailboxUrl
       FROM messages m JOIN mailboxes mb ON mb.ROWID = m.mailbox
       WHERE m.deleted = 0`,
    );
    for (const row of rows) {
      const accountMatch = /^[a-z0-9+.-]+:\/\/([^/]+)\/(.+)$/i.exec(row.mailboxUrl);
      if (accountMatch?.[2] === undefined) continue;
      const decodedMailbox = decodeUrlSegment(accountMatch[2]);
      if (EXCLUDED_MAILBOX_PATTERN.test(decodedMailbox)) continue;
      const idStr = String(row.rowId);
      activeRowIds.add(idStr);
      if (
        !hasLabels ||
        !GMAIL_ALL_MAIL_PATTERN.test(decodedMailbox) ||
        inboxLabeledIds.has(row.rowId)
      ) {
        inboxRowIds.add(idStr);
      }
    }
    return { activeRowIds, inboxRowIds };
  } finally {
    db.close();
  }
}
