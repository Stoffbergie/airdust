// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../store/queryRows.ts";
import {
  identifyEnvelopeRow,
  type MailEnvelopeIdentity,
  type RawEnvelopeIdentity,
} from "./envelopeReader.ts";
import { isSameMessage, type StoredMailIdentity } from "./mailIdentity.ts";
import { decodeUrlSegment, findEnvelopeIndex, isInboxPath } from "./mailPaths.ts";

/** Where Apple Mail keeps a stored message now, under the number it has there now. */
export interface MailScriptTarget {
  readonly message: StoredMailIdentity;
  readonly rowId: string;
  readonly accountUuid: string;
  readonly mailboxPath: ReadonlyArray<string>;
  readonly isLocal: boolean;
  readonly isGmail: boolean;
  readonly isInInbox: boolean;
  readonly hasArchive: boolean;
}

/** Mailbox names mail accounts use for their archive in different languages, in the order tried. */
export const ARCHIVE_MAILBOX_NAMES = [
  "Archive",
  "Archives",
  "Archiv",
  "Archief",
  "Argief",
  "Archivo",
  "Archivio",
  "Arquivo",
  "Arkiv",
] as const;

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

function toMailboxName(mailboxPath: ReadonlyArray<string>): string {
  return mailboxPath.join("/").replace(/\.mbox$/i, "");
}

function readLabelledInboxRows(
  db: DatabaseSync,
  rowIds: ReadonlyArray<number>,
  inboxIds: ReadonlySet<number>,
): Set<number> {
  const hasLabels =
    db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'labels'`).get() !==
    undefined;
  if (!hasLabels) return new Set();
  const rows = db
    .prepare(
      `SELECT message_id AS rowId, mailbox_id AS mailboxId FROM labels
       WHERE message_id IN (${rowIds.map(() => "?").join(", ")})`,
    )
    .all(...rowIds) as Array<{ readonly rowId: number; readonly mailboxId: number }>;
  return new Set(rows.filter((row) => inboxIds.has(row.mailboxId)).map((row) => row.rowId));
}

function readMailboxRoles(db: DatabaseSync): {
  readonly inboxIds: ReadonlySet<number>;
  readonly accountsWithArchive: ReadonlySet<string>;
} {
  const inboxIds = new Set<number>();
  const accountsWithArchive = new Set<string>();
  const gmailAccounts = new Set<string>();
  for (const row of db
    .prepare(`SELECT ROWID AS id, url FROM mailboxes WHERE url IS NOT NULL`)
    .all() as Array<{ readonly id: number; readonly url: string }>) {
    const parsed = parseMailboxUrlForScript(row.url);
    if (parsed === null) continue;
    const path = toMailboxName(parsed.mailboxPath);
    if (isInboxPath(path)) inboxIds.add(row.id);
    if (parsed.isGmail) gmailAccounts.add(parsed.accountUuid);
    if (ARCHIVE_MAILBOX_NAMES.some((name) => name === path)) {
      accountsWithArchive.add(parsed.accountUuid);
    }
  }
  return { inboxIds, accountsWithArchive: accountsWithArchive.difference(gmailAccounts) };
}

function readEnvelopeIdentities(
  db: DatabaseSync,
  condition: string,
  values: ReadonlyArray<number | string>,
): Array<MailEnvelopeIdentity> {
  return sqlAll<RawEnvelopeIdentity>(
    db,
    `SELECT m.ROWID AS rowId, m.global_message_id AS globalId, m.date_received AS dateReceived,
            mb.url AS mailboxUrl, coalesce(a.address, '') AS senderEmail,
            coalesce(mgd.message_id_header, '') AS rfcMessageId
     FROM messages m
     JOIN mailboxes mb ON mb.ROWID = m.mailbox
     LEFT JOIN addresses a ON a.ROWID = m.sender
     LEFT JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id
     WHERE m.deleted = 0 AND ${condition}`,
    JSON.stringify(values),
  ).flatMap((row) => identifyEnvelopeRow(row) ?? []);
}

/** Reads what Apple Mail has now under some numbers, whichever mailbox it is in. */
function readEnvelopesByRowId(
  db: DatabaseSync,
  rowIds: ReadonlyArray<number>,
): Array<MailEnvelopeIdentity> {
  return readEnvelopeIdentities(db, `m.ROWID IN (SELECT value FROM json_each(?))`, rowIds);
}

/** Reads every copy Apple Mail has now of some messages, whichever mailbox it is in. */
function readEnvelopesByMessageId(
  db: DatabaseSync,
  messageIds: ReadonlyArray<string>,
): Array<MailEnvelopeIdentity> {
  return readEnvelopeIdentities(
    db,
    `m.global_message_id IN (
       SELECT ROWID FROM message_global_data
       WHERE message_id_header IN (SELECT value FROM json_each(?)))`,
    messageIds,
  );
}

/** Everything in the index that may be one of the messages, by number or else by Message-ID. */
function readCandidates(
  db: DatabaseSync,
  messages: ReadonlyArray<StoredMailIdentity>,
): Array<MailEnvelopeIdentity> {
  const numbered = readEnvelopesByRowId(
    db,
    messages.map((stored) => Number(stored.external_id)),
  );
  const envByRowId = new Map(numbered.map((env) => [env.rowId, env]));
  const renumbered = messages.filter((stored) => {
    const env = envByRowId.get(Number(stored.external_id));
    return env === undefined || !isSameMessage(stored, env);
  });
  if (renumbered.length === 0) return numbered;
  const copies = readEnvelopesByMessageId(
    db,
    renumbered.map((stored) => stored.global_key),
  );
  return [...numbered, ...copies.filter((env) => !envByRowId.has(env.rowId))];
}

function readScriptTargets(
  db: DatabaseSync,
  messages: ReadonlyArray<StoredMailIdentity>,
): Array<MailScriptTarget> {
  const { inboxIds, accountsWithArchive } = readMailboxRoles(db);
  const candidates = readCandidates(db, messages);
  const labelledInbox = readLabelledInboxRows(
    db,
    candidates.map((env) => env.rowId),
    inboxIds,
  );
  const located = candidates.flatMap((env) => {
    const mailbox = parseMailboxUrlForScript(env.mailboxUrl);
    if (mailbox === null) return [];
    const isInInbox =
      isInboxPath(toMailboxName(mailbox.mailboxPath)) || labelledInbox.has(env.rowId);
    const hasArchive = accountsWithArchive.has(mailbox.accountUuid);
    return [{ env, target: { ...mailbox, rowId: String(env.rowId), isInInbox, hasArchive } }];
  });
  const takenRowIds = new Set<string>();
  return messages.flatMap((message) => {
    const copies = located
      .filter(({ env, target }) => !takenRowIds.has(target.rowId) && isSameMessage(message, env))
      .map(({ target }) => target);
    const target =
      copies.find((copy) => copy.rowId === message.external_id) ??
      copies.find((copy) => copy.isInInbox) ??
      copies[0];
    if (target === undefined) return [];
    takenRowIds.add(target.rowId);
    return [{ ...target, message }];
  });
}

/**
 * Finds where Apple Mail keeps stored messages now, leaving out those it no longer has. Undefined
 * when its index cannot be found.
 */
export function lookupMailScriptTargets(
  messages: ReadonlyArray<StoredMailIdentity>,
  overrideIndexPath?: string,
): Array<MailScriptTarget> | undefined {
  if (messages.length === 0) return [];
  const indexPath = overrideIndexPath ?? findEnvelopeIndex()?.indexPath;
  if (indexPath === undefined) return undefined;
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 1500 });
  try {
    return readScriptTargets(db, messages);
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
