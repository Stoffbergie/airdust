import type { DatabaseSync } from "node:sqlite";

import { isNumberedMessageId, messageIdForms } from "../adapters/mail/mailIdentity.ts";
import { bareMessageId } from "../adapters/mail/storedMailFiles.ts";
import { sqlAll } from "./queryRows.ts";

const CHUNK_SIZE = 200;

interface LinkableMail {
  readonly accountId: string;
  readonly messageId: string;
  readonly senderEmail: string;
  readonly createdAt: number;
}

function queryStoredMails(
  db: DatabaseSync,
  messageIds: ReadonlyArray<string>,
): Array<LinkableMail> {
  const stored: Array<LinkableMail> = [];
  for (let start = 0; start < messageIds.length; start += CHUNK_SIZE) {
    const forms = messageIds.slice(start, start + CHUNK_SIZE).flatMap(messageIdForms);
    const rows = sqlAll<LinkableMail>(
      db,
      `SELECT account_id AS accountId, global_key AS messageId, sender_email AS senderEmail,
              created_at AS createdAt
       FROM items WHERE source = 'mail' AND global_key IN (${forms.map(() => "?").join(", ")})`,
      ...forms,
    );
    stored.push(...rows);
  }
  return stored;
}

/** Finds the ids one account has on different mails. The same mail in two accounts is no such case. */
function findSharedMessageIds(
  db: DatabaseSync,
  mails: ReadonlyArray<LinkableMail>,
): ReadonlySet<string> {
  const named = mails.filter((mail) => !isNumberedMessageId(mail.messageId));
  const stored = queryStoredMails(
    db,
    named.map((mail) => mail.messageId),
  );
  const contentByKey = new Map<string, string>();
  const shared = new Set<string>();
  for (const { accountId, messageId, senderEmail, createdAt } of [...named, ...stored]) {
    const bareId = bareMessageId(messageId);
    const key = JSON.stringify([accountId, bareId]);
    const content = JSON.stringify([senderEmail.toLowerCase(), createdAt]);
    const known = contentByKey.get(key);
    if (known === undefined) contentByKey.set(key, content);
    else if (known !== content) shared.add(bareId);
  }
  return shared;
}

/** Gives the link macOS opens each of these mails by, or none when it could open another mail. */
export function createMailLinker(
  db: DatabaseSync,
  mails: ReadonlyArray<LinkableMail>,
): (messageId: string) => string | undefined {
  const sharedIds = findSharedMessageIds(db, mails);
  return (messageId) => {
    const bareId = bareMessageId(messageId);
    if (isNumberedMessageId(messageId) || sharedIds.has(bareId)) return undefined;
    return `message://${encodeURIComponent(`<${bareId}>`)}`;
  };
}
