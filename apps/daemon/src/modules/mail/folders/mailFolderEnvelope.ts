import type { DatabaseSync } from "node:sqlite";

import { rowIdOfShownMessage } from "@airdust/shared/mail/mailMessageId";

import { decodeMimeHeaderWord } from "../../../formats/mimeHeaderWords.ts";
import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { identityOfCurrent, messageIdForms, shownFolderMessageId } from "../store/mailIdentity.ts";
import {
  findEnvelopeIndex,
  isShownMail,
  readEnvelopesByMessageId,
  readEnvelopesByRowId,
  readMailboxCatalog,
  readMailStoreUuid,
  withEnvelopeIndex,
} from "../sync/envelopeReader.ts";
import { mailboxDirectory, resolveEmlxPath } from "../sync/mailPaths.ts";

/** Who a message went to, each as `Name <address>` or the bare address. */
export interface MailRecipients {
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
}

/** Apple Mail's numbers for the headers a recipient can be in; Bcc has another one. */
const TO = 0;
const CC = 1;

function hasRecipientOrder(db: DatabaseSync): boolean {
  const columns = sqlAll(
    db,
    `SELECT 1 FROM pragma_table_info('recipients') WHERE name IN ('type', 'position')`,
  );
  return columns.length === 2;
}

/** Reads who messages went to without opening their files, by their `identityOfCurrent`. */
export function readRecipients(
  db: DatabaseSync,
  messages: ReadonlyArray<MailEnvelopeRecord>,
): ReadonlyMap<string, MailRecipients> {
  if (messages.length === 0 || !hasRecipientOrder(db)) return new Map();
  const rows = sqlAll<{
    readonly rowId: number;
    readonly type: number;
    readonly name: string;
    readonly address: string;
  }>(
    db,
    `SELECT r.message AS rowId, r.type, coalesce(trim(a.comment), '') AS name,
            trim(a.address) AS address
     FROM recipients r JOIN addresses a ON a.ROWID = r.address
     WHERE r.message IN (SELECT value FROM json_each(?)) AND trim(a.address) <> ''
     ORDER BY r.message, r.type, r.position`,
    JSON.stringify(messages.map((message) => message.rowId)),
  );
  const byRowId = Map.groupBy(rows, (row) => row.rowId);
  const listFor = (rowId: number, type: number) =>
    (byRowId.get(rowId) ?? [])
      .filter((row) => row.type === type)
      .map(({ name, address }) =>
        name === "" ? address : `${decodeMimeHeaderWord(name)} <${address}>`,
      );
  return new Map(
    messages
      .filter((message) => byRowId.has(message.rowId))
      .map((message) => [
        identityOfCurrent(message),
        { to: listFor(message.rowId, TO), cc: listFor(message.rowId, CC) },
      ]),
  );
}

/** A message read directly from an Apple Mail folder, with its file when Mail keeps one. */
export interface FolderEnvelopeDetailRow extends MailEnvelopeRecord {
  readonly emlxPath?: string | undefined;
  readonly recipients?: MailRecipients | undefined;
}

/** Reads a single Apple Mail envelope + `.emlx` path by ROWID for folder message detail view. */
export function readMailFolderEnvelopeById(
  rowId: number,
  mailRoot?: string,
): FolderEnvelopeDetailRow | undefined {
  try {
    const found = findEnvelopeIndex(mailRoot);
    if (found === undefined) return undefined;
    return withEnvelopeIndex(found.indexPath, (db) => {
      const env = readEnvelopesByRowId(db, [rowId])[0];
      if (env === undefined) return undefined;
      return {
        ...env,
        recipients: readRecipients(db, [env]).get(identityOfCurrent(env)),
        emlxPath: resolveEmlxPath({
          versionRoot: found.versionRoot,
          mailboxRelPath: mailboxDirectory(env.mailboxUrl),
          storeUuid: readMailStoreUuid(db),
          rowId,
        }),
      };
    });
  } catch {
    return undefined;
  }
}

function keepShownMail(
  db: DatabaseSync,
  envelopes: ReadonlyArray<MailEnvelopeRecord>,
): ReadonlyArray<MailEnvelopeRecord> {
  const shown = sqlAll<{ readonly rowId: number }>(
    db,
    `SELECT m.ROWID AS rowId FROM messages m WHERE m.ROWID IN (SELECT value FROM json_each(?))
       AND ${isShownMail(db, readMailboxCatalog(db))}`,
    JSON.stringify(envelopes.map(({ rowId }) => rowId)),
  );
  const shownIds = new Set(shown.map(({ rowId }) => rowId));
  return envelopes.filter(({ rowId }) => shownIds.has(rowId));
}

/** Finds a message in Apple Mail by its Message-ID, by default outside its trash, junk and drafts. */
export function readMailByMessageId(
  messageId: string,
  options?: { readonly inEveryFolder: true },
): ReadonlyArray<MailEnvelopeRecord> {
  const forms = messageIdForms(messageId);
  if (forms[0].length === 0) return [];
  try {
    const found = findEnvelopeIndex();
    if (found === undefined) return [];
    return withEnvelopeIndex(found.indexPath, (db) => {
      const copies = readEnvelopesByMessageId(db, forms);
      return options?.inEveryFolder ? copies : keepShownMail(db, copies);
    });
  } catch {
    return [];
  }
}

/** Whether recipients, which 0.2.2 saved as display names, include the sender of a message. */
function isAddressedToSender(recipients: string, env: MailEnvelopeRecord): boolean {
  const addressed = recipients.toLowerCase();
  return [env.senderName, env.senderEmail].some(
    (sender) => sender !== "" && addressed.includes(sender.toLowerCase()),
  );
}

/**
 * Gives replies waiting under a folder message's bare number, as 0.2.2 saved them, the id the app
 * knows that message by now. Only for an index that still has the numbers of that time. When that
 * is uncertain, only a reply from the message's account to its sender gets the id.
 */
export function renameFolderReplies(
  store: StoreDb,
  indexPath: string,
  options: { readonly isUncertain: boolean },
): void {
  const replies = sqlAll<{
    readonly id: string;
    readonly accountId: string;
    readonly rowId: number;
    readonly recipients: string;
  }>(
    store.db,
    `SELECT id, account_id AS accountId, CAST(substr(json_extract(payload_json, '$.inboxId'), 12) AS INTEGER) AS rowId,
            coalesce(json_extract(payload_json, '$.recipients'), '') AS recipients
     FROM outbox
     WHERE kind = 'mail_reply' AND json_extract(payload_json, '$.inboxId') LIKE 'folder-row-%'
       AND json_extract(payload_json, '$.inboxId') NOT LIKE 'folder-row-%-%'`,
  );
  if (replies.length === 0) return;
  const rowIds = replies.map((reply) => reply.rowId);
  const current = withEnvelopeIndex(indexPath, (db) => readEnvelopesByRowId(db, rowIds));
  const messages = new Map(current.map((env) => [env.rowId, env]));
  const rename = store.db.prepare(
    `UPDATE outbox SET payload_json = json_set(payload_json, '$.inboxId', ?) WHERE id = ?`,
  );
  for (const { id, accountId, rowId, recipients } of replies) {
    const env = messages.get(rowId);
    if (env === undefined) continue;
    const isLikely = accountId === env.accountId && isAddressedToSender(recipients, env);
    if (options.isUncertain && !isLikely) continue;
    rename.run(shownFolderMessageId(env), id);
  }
}

/** Reads the message a folder listed as `shownId`, unless its row is another message's by now. */
export function readShownFolderMessage(shownId: string): FolderEnvelopeDetailRow | undefined {
  const rowId = /^folder-row-(\d+)$/.exec(rowIdOfShownMessage(shownId))?.[1];
  if (rowId === undefined) return undefined;
  const env = readMailFolderEnvelopeById(Number(rowId));
  return env !== undefined && shownFolderMessageId(env) === shownId ? env : undefined;
}

/** Whether a message the app knows is in the trash, junk or drafts of Apple Mail by now. */
export function isFiledOutOfSight(shownId: string): boolean {
  const env = readShownFolderMessage(shownId.replace(/^mail-row-/, "folder-row-"));
  const found = env && findEnvelopeIndex();
  if (env === undefined || found === undefined) return false;
  return withEnvelopeIndex(found.indexPath, (db) => keepShownMail(db, [env]).length === 0);
}
