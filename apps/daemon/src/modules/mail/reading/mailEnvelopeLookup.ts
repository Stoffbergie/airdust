// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";

import { hasTable, sqlGet } from "../../../store/queryRows.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { ARCHIVE_MAILBOX_NAMES } from "../folders/mailboxCatalog.ts";
import { isSameMessage, messageIdForms, type StoredMailIdentity } from "../store/mailIdentity.ts";
import {
  readEnvelopesByMessageId,
  readEnvelopesByRowId,
  readMailboxCatalog,
} from "../sync/envelopeReader.ts";
import {
  decodeUrlSegment,
  findEnvelopeIndex,
  isInboxPath,
  readIndexWrittenAt,
} from "../sync/mailPaths.ts";

/** Where Apple Mail keeps a stored message now, under the number it has there now. */
export interface MailScriptTarget {
  readonly message: StoredMailIdentity;
  readonly rowId: string;
  readonly conversationId: string;
  readonly accountUuid: string;
  readonly mailboxPath: ReadonlyArray<string>;
  readonly isLocal: boolean;
  readonly isGmail: boolean;
  readonly isInInbox: boolean;
  readonly hasArchive: boolean;
  /** The inbox of its account, by the name it has there. */
  /** The inbox it is in, or nothing when it is in none or that is not certain. */
  readonly inboxPath?: ReadonlyArray<string> | undefined;
}

/** Splits a mailbox URL into what a script names it by, with every folder name as Mail has it. */
export function parseMailboxUrlForScript(url: string): {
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
  readonly inboxPaths: ReadonlyMap<string, ReadonlyArray<ReadonlyArray<string>>>;
} {
  const inboxIds = new Set<number>();
  const inboxPaths = new Map<string, Array<ReadonlyArray<string>>>();
  const accountsWithArchive = new Set<string>();
  const gmailAccounts = new Set<string>();
  for (const row of db
    .prepare(`SELECT ROWID AS id, url FROM mailboxes WHERE url IS NOT NULL`)
    .all() as Array<{ readonly id: number; readonly url: string }>) {
    const parsed = parseMailboxUrlForScript(row.url);
    if (parsed === null) continue;
    const path = toMailboxName(parsed.mailboxPath);
    if (isInboxPath(path)) {
      inboxIds.add(row.id);
      const earlier = inboxPaths.get(parsed.accountUuid) ?? [];
      inboxPaths.set(parsed.accountUuid, [...earlier, parsed.mailboxPath]);
    }
    if (parsed.isGmail) gmailAccounts.add(parsed.accountUuid);
    if (ARCHIVE_MAILBOX_NAMES.some((name) => name === path)) {
      accountsWithArchive.add(parsed.accountUuid);
    }
  }
  return {
    inboxIds,
    inboxPaths,
    accountsWithArchive: accountsWithArchive.difference(gmailAccounts),
  };
}

/** Everything in the index that may be one of the messages, by number or else by Message-ID. */
function readCandidates(
  db: DatabaseSync,
  messages: ReadonlyArray<StoredMailIdentity>,
): Array<MailEnvelopeRecord> {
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
  leftOut: ReadonlyArray<string> | undefined,
): Array<MailScriptTarget> {
  const { inboxIds, inboxPaths, accountsWithArchive } = readMailboxRoles(db);
  const candidates = readCandidates(db, messages);
  const labelledInbox = readLabelledInboxRows(
    db,
    candidates.map((env) => env.rowId),
    inboxIds,
  );
  const located = candidates.flatMap((env) => {
    const mailbox = parseMailboxUrlForScript(env.mailboxUrl);
    if (mailbox === null) return [];
    const isInbox = isInboxPath(toMailboxName(mailbox.mailboxPath));
    const isInInbox = isInbox || labelledInbox.has(env.rowId);
    const hasArchive = accountsWithArchive.has(mailbox.accountUuid);
    const { rowId, conversationId } = env;
    const [onlyInbox, ...others] = inboxPaths.get(mailbox.accountUuid) ?? [];
    const labelled = isInInbox && others.length === 0 ? onlyInbox : undefined;
    const inboxPath = isInbox ? mailbox.mailboxPath : labelled;
    const place = { isInInbox, hasArchive, inboxPath };
    const target = { ...mailbox, rowId: String(rowId), conversationId, ...place };
    return [{ env, target }];
  });
  const takenRowIds = new Set(leftOut);
  return messages.flatMap((message) => {
    const copies = located
      .filter(({ env, target }) => !takenRowIds.has(target.rowId) && isSameMessage(message, env))
      .map(({ target }) => target);
    const target =
      copies.find((copy) => copy.rowId === message.external_id) ??
      copies.find((copy) => copy.isInInbox) ??
      (leftOut === undefined || copies.length === 1 ? copies[0] : undefined);
    if (target === undefined) return [];
    takenRowIds.add(target.rowId);
    return [{ ...target, message }];
  });
}

/** Reads Apple Mail's index. Undefined when that cannot be found. */
function readIndex<Result>(read: (db: DatabaseSync) => Result): Result | undefined {
  const indexPath = findEnvelopeIndex()?.indexPath;
  if (indexPath === undefined) return undefined;
  const db = new DatabaseSync(indexPath, { readOnly: true, timeout: 1500 });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/**
 * Finds where Apple Mail keeps stored messages now, leaving out those it no longer has. With
 * `leftOut`, the row ids of copies that are not meant, it also leaves out a message that can still
 * be more than one copy. Undefined when Apple Mail's index cannot be found.
 */
export function lookupMailScriptTargets(
  messages: ReadonlyArray<StoredMailIdentity>,
  leftOut?: ReadonlyArray<string>,
): Array<MailScriptTarget> | undefined {
  if (messages.length === 0) return [];
  return readIndex((db) => readScriptTargets(db, messages, leftOut));
}

/**
 * Reads where messages are before they are moved: the one inbox they are all in, if that is
 * certain, and the row ids of their copies elsewhere, such as in Sent. Undefined when none is in an
 * inbox.
 */
export function lookupMoveStart(messages: ReadonlyArray<StoredMailIdentity>):
  | {
      readonly inboxPath: ReadonlyArray<string> | undefined;
      readonly otherCopies: ReadonlyArray<string>;
    }
  | undefined {
  return readIndex((db) => {
    const inInbox = readScriptTargets(db, messages, undefined).filter((copy) => copy.isInInbox);
    const [first] = inInbox;
    if (first === undefined) return undefined;
    const inInboxIds = new Set(inInbox.map((target) => target.rowId));
    const keys = messages.map((message) => message.global_key);
    const rowIds = readEnvelopesByMessageId(db, keys).map((env) => String(env.rowId));
    const inboxes = new Set(inInbox.map(({ inboxPath }) => inboxPath?.join("/")));
    return {
      inboxPath: inboxes.size === 1 ? first.inboxPath : undefined,
      otherCopies: rowIds.filter((rowId) => !inInboxIds.has(rowId)),
    };
  });
}

/** Whether Apple Mail wrote its index after this moment, so that it knows what was done before. */
export function isIndexWrittenSince(moment: number): boolean {
  const indexPath = findEnvelopeIndex()?.indexPath;
  return indexPath !== undefined && readIndexWrittenAt(indexPath) > moment;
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

/** The Sent mailboxes, and whether they include that of the account, or of all when it is unknown. */
function readSentMailboxes(
  db: DatabaseSync,
  accountId: string | undefined,
): { readonly rowIds: ReadonlyArray<number>; readonly isComplete: boolean } {
  const onThisMac = db
    .prepare(`SELECT ROWID AS rowId FROM mailboxes WHERE lower(url) LIKE 'local://%/sent%'`)
    .all() as Array<{ readonly rowId: number }>;
  const mailboxes = readMailboxCatalog(db);
  const sent = mailboxes.filter(({ role }) => role === "sent");
  const known = new Set(sent.map((mailbox) => mailbox.accountId));
  const keepsSentOnThisMac = (url: string) => onThisMac.length > 0 && /^pop/i.test(url);
  const asked = mailboxes.filter((box) => accountId === undefined || box.accountId === accountId);
  return {
    rowIds: [...sent, ...onThisMac].map(({ rowId }) => rowId),
    isComplete:
      asked.length > 0 &&
      asked.every((box) => known.has(box.accountId) || keepsSentOnThisMac(box.url)),
  };
}

/**
 * Checks whether a Sent mailbox has a copy with our `Message-ID`. Returns nothing when Mail's index
 * cannot be read or the account has no mailbox known as Sent, which does not mean that the mail was
 * not sent.
 */
export function hasSentCopyByMessageId(
  messageId: string,
  overrideIndexPath?: string,
  accountId?: string,
): boolean | undefined {
  const [bare, bracketed] = messageIdForms(messageId);
  if (bare.length === 0) return false;
  const indexPath = overrideIndexPath ?? findEnvelopeIndex()?.indexPath;
  if (indexPath === undefined) return undefined;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(indexPath, { readOnly: true, timeout: 1500 });
    const sent = readSentMailboxes(db, accountId);
    const sentIds = sent.rowIds.join(",");
    const labelledSent = hasTable(db, "labels")
      ? `OR m.ROWID IN (SELECT message_id FROM labels WHERE mailbox_id IN (${sentIds}))`
      : "";
    const row = db
      .prepare(
        `SELECT 1 AS hit
         FROM messages m
         JOIN message_global_data mgd ON mgd.ROWID = m.global_message_id
         WHERE m.deleted = 0
           AND (m.mailbox IN (${sentIds}) ${labelledSent})
           AND (mgd.message_id_header = ? OR mgd.message_id_header = ?)
         LIMIT 1`,
      )
      .get(bare, bracketed);
    if (row !== undefined) return true;
    return sent.isComplete ? false : undefined;
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

/** The highest number the index has given a message, or nothing when it does not keep that. */
export function readHighestRowId(db: DatabaseSync): number | undefined {
  if (!hasTable(db, "sqlite_sequence")) return undefined;
  return sqlGet<{ readonly seq: number }>(
    db,
    `SELECT seq FROM sqlite_sequence WHERE name = 'messages'`,
  )?.seq;
}
