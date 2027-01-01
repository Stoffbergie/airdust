// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  InboxItemView,
  MailFolderKind,
  MailFolderSummary,
  MailMoveFolder,
} from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { formatClock, formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import { sqlAll } from "../../../store/queryRows.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { shownFolderMessageId } from "../store/mailIdentity.ts";
import {
  BACKGROUND_LOCK_WAIT_MS,
  findEnvelopeIndex,
  readFolderEnvelopes,
  readMailboxCatalog,
  withEnvelopeIndex,
} from "../sync/envelopeReader.ts";
import { readIndexFileStamp } from "../sync/mailPaths.ts";
import { personMeta } from "../sync/mailSyncHelpers.ts";
import { type CatalogMailbox, isContainerMailbox } from "./mailboxCatalog.ts";

interface MailboxCountRow {
  readonly rowId: number;
  readonly totalCount: number;
  readonly unreadCount: number;
}

/** The name of a folder with the folders it is in, without the one Gmail puts its own in. */
function folderDisplayName(mailbox: CatalogMailbox): string {
  const [root = "", ...rest] = mailbox.path;
  return /^\[(?:gmail|google mail)\]$/i.test(root) ? rest.join(" / ") : mailbox.path.join(" / ");
}

function readMailFolders(indexPath: string): Array<MailFolderSummary> {
  const read = (db: DatabaseSync): Array<MailFolderSummary> => {
    const counts = new Map(
      sqlAll<MailboxCountRow>(
        db,
        `SELECT ROWID AS rowId, max(0, total_count - deleted_count) AS totalCount,
                max(0, unread_count) AS unreadCount
         FROM mailboxes`,
      ).map((row) => [row.rowId, row]),
    );
    return readMailboxCatalog(db)
      .filter((mailbox) => !isContainerMailbox(mailbox))
      .map((mailbox) => ({
        id: mailbox.url,
        accountId: mailbox.accountId,
        name: folderDisplayName(mailbox),
        path: mailbox.path.join("/"),
        role: mailbox.role,
        unreadCount: counts.get(mailbox.rowId)?.unreadCount ?? 0,
        totalCount: counts.get(mailbox.rowId)?.totalCount ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  };
  return withEnvelopeIndex(indexPath, read, BACKGROUND_LOCK_WAIT_MS);
}

let lastRead: {
  readonly mailRoot: string | undefined;
  readonly fileStamp: string | undefined;
  readonly folders: ReadonlyArray<MailFolderSummary>;
} = { mailRoot: undefined, fileStamp: undefined, folders: [] };

function readFoldersAgain(mailRoot: string | undefined): void {
  const found = findEnvelopeIndex(mailRoot);
  if (found === undefined) return;
  const fileStamp = `${found.indexPath} ${readIndexFileStamp(found.indexPath)}`;
  if (fileStamp === lastRead.fileStamp) return;
  lastRead = { mailRoot, fileStamp, folders: readMailFolders(found.indexPath) };
}

/**
 * Discovers all real Apple Mail folders with their counts from `Envelope Index`. While Mail has the
 * index locked, half written or away, the folders stay as they were last read.
 */
export function discoverMailFolders(
  mailRoot?: string,
  enabledAccountIds?: ReadonlySet<string>,
): Array<MailFolderSummary> {
  if (lastRead.mailRoot !== mailRoot) lastRead = { mailRoot, fileStamp: undefined, folders: [] };
  try {
    readFoldersAgain(mailRoot);
  } catch {
    void 0;
  }
  return lastRead.folders.filter(
    (folder) => enabledAccountIds === undefined || enabledAccountIds.has(folder.accountId),
  );
}

interface FolderQuery {
  readonly role: MailFolderKind;
  readonly accountId?: string | undefined;
  readonly folderId?: string | undefined;
  readonly enabledAccountIds?: ReadonlySet<string> | undefined;
}

function matchesFolderQuery(mailbox: CatalogMailbox, query: FolderQuery): boolean {
  const { enabledAccountIds, accountId, folderId, role } = query;
  if (enabledAccountIds !== undefined && !enabledAccountIds.has(mailbox.accountId)) return false;
  if (folderId !== undefined) return mailbox.url === folderId;
  if (accountId !== undefined && mailbox.accountId !== accountId) return false;
  return mailbox.role === role;
}

/** Shows a message of an Apple Mail folder as a list row. */
export function toFolderItem(
  env: MailEnvelopeRecord,
  accountLabels: ReadonlyMap<string, string>,
): InboxItemView {
  const meta = personMeta(env.senderEmail, env.senderName, false);
  return {
    id: shownFolderMessageId(env),
    kind: "mail",
    source: "mail",
    accountId: env.accountId,
    account: accountLabels.get(env.accountId) ?? env.accountId,
    group: formatDayLabel(env.dateReceivedMs, Date.now()),
    sender: env.senderName,
    senderEmail: env.senderEmail || undefined,
    title: env.subject || "(no subject)",
    snippet: env.summary,
    time: formatClock(env.dateReceivedMs),
    arrivedAt: env.dateReceivedMs,
    initials: meta.initials,
    tint: meta.tint as AvatarTint,
    unread: !env.read,
    flagged: env.flagged,
    rev: 1,
  };
}

/**
 * Reads the newest messages from a live Apple Mail folder role or specific mailbox URL. Throws when
 * Apple Mail's index cannot be read, so an unreadable folder never looks like an empty one.
 */
export function readMailFolderItems(
  options: FolderQuery & {
    readonly accountLabels: ReadonlyMap<string, string>;
    readonly mailRoot?: string | undefined;
    readonly limit: number;
  },
): Array<InboxItemView> {
  const found = findEnvelopeIndex(options.mailRoot);
  if (found === undefined) throw new KnownFailure("Apple Mail cannot be read on this Mac.");
  return withEnvelopeIndex(found.indexPath, (db) => {
    const mailboxes = readMailboxCatalog(db);
    const wanted = mailboxes.filter((mailbox) => matchesFolderQuery(mailbox, options));
    if (wanted.length === 0) return [];
    return readFolderEnvelopes(db, wanted, mailboxes, options.limit);
  }).map((env) => toFolderItem(env, options.accountLabels));
}

/** Somebody in a conversation, with the address their mail comes from. */
export interface ThreadPerson {
  readonly name: string;
  readonly email: string;
}

/** The mailboxes of one account, and who of some people has the most mail in each, by its row. */
export interface AccountMailboxes {
  readonly mailboxes: ReadonlyArray<CatalogMailbox>;
  readonly familiar: ReadonlyMap<number, NonNullable<MailMoveFolder["familiar"]>>;
}

function readFamiliarPeople(
  db: DatabaseSync,
  people: ReadonlyArray<ThreadPerson>,
): AccountMailboxes["familiar"] {
  if (people.length === 0) return new Map();
  const nameByEmail = new Map(people.map(({ name, email }) => [email.toLowerCase(), name]));
  const rows = sqlAll<{
    readonly mailbox: number;
    readonly email: string;
    readonly count: number;
  }>(
    db,
    `SELECT m.mailbox, lower(a.address) AS email, count(*) AS count
     FROM addresses a JOIN messages m ON m.sender = a.ROWID
     WHERE a.address COLLATE NOCASE IN (SELECT value FROM json_each(?)) AND m.deleted = 0
     GROUP BY m.mailbox, lower(a.address) ORDER BY count`,
    JSON.stringify([...nameByEmail.keys()]),
  );
  return new Map(
    rows.map(({ mailbox, email, count }) => [
      mailbox,
      { name: nameByEmail.get(email) ?? email, count },
    ]),
  );
}

/** Reads the mailboxes of an account, and which of them hold mail from these people. */
export function readAccountMailboxes(
  accountId: string,
  people: ReadonlyArray<ThreadPerson>,
): AccountMailboxes {
  const found = findEnvelopeIndex();
  if (found === undefined) throw new KnownFailure("Apple Mail cannot be read on this Mac");
  return withEnvelopeIndex(found.indexPath, (db) => ({
    mailboxes: readMailboxCatalog(db).filter((mailbox) => mailbox.accountId === accountId),
    familiar: readFamiliarPeople(db, people),
  }));
}
