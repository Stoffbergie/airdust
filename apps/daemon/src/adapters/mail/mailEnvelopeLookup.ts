// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";

import { decodeUrlSegment, findEnvelopeIndex } from "./mailPaths.ts";

/** Resolved Apple Mail mailbox location for a live Envelope Index message row. */
export interface MailScriptTarget {
  readonly rowId: string;
  readonly accountUuid: string;
  readonly mailboxPath: ReadonlyArray<string>;
  readonly isLocal: boolean;
  readonly isGmail: boolean;
}

function parseMailboxUrlForScript(url: string): {
  readonly accountUuid: string;
  readonly mailboxPath: ReadonlyArray<string>;
  readonly isLocal: boolean;
  readonly isGmail: boolean;
} | null {
  const match = /^([a-z0-9+.-]+):\/\/([^/]*)\/(.+)$/i.exec(url);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  const scheme = match[1].toLowerCase();
  const accountUuid = decodeUrlSegment(match[2]);
  const mailboxPath = match[3]
    .split("/")
    .map((seg) => decodeUrlSegment(seg))
    .filter((seg) => seg.length > 0);
  if (mailboxPath.length === 0) return null;
  const isLocal = scheme === "local";
  const isGmail =
    mailboxPath.some((seg) => seg.toLowerCase() === "[gmail]") ||
    url.toLowerCase().includes("%5bgmail%5d");
  return { accountUuid, mailboxPath, isLocal, isGmail };
}

/** Looks up live Apple Mail mailbox targets for numeric row IDs directly in `Envelope Index`. */
export function lookupMailScriptTargets(
  rowIds: ReadonlyArray<string>,
  overrideIndexPath?: string,
): Array<MailScriptTarget> {
  const numericIds = rowIds.filter((id) => /^\d{1,18}$/.test(id)).map((id) => Number(id));
  if (numericIds.length === 0) return [];
  const indexPath = overrideIndexPath ?? findEnvelopeIndex()?.indexPath;
  if (indexPath === undefined) return [];
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 1500 });
  try {
    const placeholders = numericIds.map(() => "?").join(", ");
    const rows = db
      .prepare(
        `SELECT m.ROWID AS rowId, mb.url AS mailboxUrl
         FROM messages m
         JOIN mailboxes mb ON mb.ROWID = m.mailbox
         WHERE m.ROWID IN (${placeholders}) AND m.deleted = 0`,
      )
      .all(...numericIds) as Array<{ readonly rowId: number; readonly mailboxUrl: string }>;
    const targets: Array<MailScriptTarget> = [];
    for (const row of rows) {
      const parsed = parseMailboxUrlForScript(row.mailboxUrl);
      if (parsed === null) continue;
      targets.push({
        rowId: String(row.rowId),
        accountUuid: parsed.accountUuid,
        mailboxPath: parsed.mailboxPath,
        isLocal: parsed.isLocal,
        isGmail: parsed.isGmail,
      });
    }
    return targets;
  } catch {
    return [];
  } finally {
    db.close();
  }
}

/** Finds an Apple Mail imported local mailbox path (`Import/<name>` or `Import-N/<name>`). */
export function findImportedMailboxPath(
  packageName: string,
  overrideIndexPath?: string,
): ReadonlyArray<string> | undefined {
  const indexPath = overrideIndexPath ?? findEnvelopeIndex()?.indexPath;
  if (indexPath === undefined) return undefined;
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 1500 });
  try {
    const rows = db.prepare(`SELECT url FROM mailboxes WHERE url LIKE 'local://%'`).all() as Array<{
      readonly url: string;
    }>;
    for (const row of rows) {
      const parsed = parseMailboxUrlForScript(row.url);
      if (parsed === null || !parsed.isLocal) continue;
      const last = parsed.mailboxPath[parsed.mailboxPath.length - 1];
      if (last === packageName) {
        return parsed.mailboxPath;
      }
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    db.close();
  }
}

/** Checks whether a sent copy matching our stamped `Message-ID` exists in any Sent mailbox. */
export function hasSentCopyByMessageId(messageId: string, overrideIndexPath?: string): boolean {
  const cleaned = messageId.trim().replace(/^<|>$/g, "");
  if (cleaned.length === 0) return false;
  const indexPath = overrideIndexPath ?? findEnvelopeIndex()?.indexPath;
  if (indexPath === undefined) return false;
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 1500 });
  try {
    const row = db
      .prepare(
        `SELECT 1 AS hit
         FROM messages m
         JOIN mailboxes mb ON mb.ROWID = m.mailbox
         JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id
         WHERE m.deleted = 0
           AND (lower(mb.url) LIKE '%/sent%' OR lower(mb.url) LIKE '%/sent%20messages%' OR lower(mb.url) LIKE '%/sent%20mail%')
           AND (mgd.message_id_header = ? OR mgd.message_id_header = ?)
         LIMIT 1`,
      )
      .get(cleaned, `<${cleaned}>`);
    return row !== undefined;
  } catch {
    return false;
  } finally {
    db.close();
  }
}
