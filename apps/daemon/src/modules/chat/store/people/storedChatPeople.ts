import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../../../store/queryRows.ts";
import { toPersonKey } from "../../../people/store/personPictures.ts";
import { UNNAMED_PERSON } from "../../messages/chatMessage.ts";
import { UNNAMED_CHAT } from "../list/unnamedChat.ts";

/** Someone in Teams or Slack as last read. */
export interface StoredChatPerson {
  readonly personId: string;
  readonly name: string;
  readonly role: string;
  readonly email: string;
  readonly isSelf: boolean;
  readonly isBot: boolean;
}

/** Lists which of these people were read since a moment. */
export function listPeopleReadSince(
  db: DatabaseSync,
  accountId: string,
  sinceMs: number,
): ReadonlySet<string> {
  const rows = sqlAll<{ readonly person_key: string }>(
    db,
    `SELECT person_key FROM chat_people WHERE account_id = ? AND read_at > ?`,
    accountId,
    sinceMs,
  );
  return new Set(rows.map((row) => row.person_key));
}

/** Stores who people are, and returns whether anything about them is new. */
export function saveChatPeople(
  db: DatabaseSync,
  accountId: string,
  people: ReadonlyArray<StoredChatPerson>,
  nowMs: number,
): boolean {
  const known = db.prepare(
    `SELECT 1 FROM chat_people
     WHERE account_id = ? AND person_key = ? AND name = ? AND role = ? AND email = ? AND is_bot = ?`,
  );
  const save = db.prepare(
    `INSERT OR REPLACE INTO chat_people(
       account_id, person_key, name, role, email, is_self, is_bot, read_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let isChanged = false;
  for (const { personId, name, role, email, isSelf, isBot } of people) {
    const key = toPersonKey(personId);
    const bot = isBot ? 1 : 0;
    if (known.get(accountId, key, name, role, email, bot) === undefined) isChanged = true;
    save.run(accountId, key, name, role, email, isSelf ? 1 : 0, bot, nowMs);
  }
  return isChanged;
}

/** Gives other people who were read before the name they have now, and returns whether any is new. */
export function renameChatPeople(
  db: DatabaseSync,
  accountId: string,
  names: ReadonlyArray<readonly [personId: string, name: string]>,
): boolean {
  const rename = db.prepare(
    `UPDATE chat_people SET name = ?1
     WHERE account_id = ?2 AND person_key = ?3 AND is_self = 0 AND name <> ?1`,
  );
  const changes = names.map(([personId, name]) =>
    Number(rename.run(name, accountId, toPersonKey(personId)).changes),
  );
  return changes.some((count) => count > 0);
}

/** Forgets who is neither in a list nor in a conversation, and returns whether there was anyone. */
export function forgetOtherPeople(
  db: DatabaseSync,
  accountId: string,
  personIds: ReadonlyArray<string>,
): boolean {
  const forgotten = db
    .prepare(
      `DELETE FROM chat_people
       WHERE account_id = ?1 AND is_self = 0
         AND person_key NOT IN (SELECT value FROM json_each(?2))
         AND person_key NOT IN (
           SELECT m.person_key FROM chat_members m JOIN containers c ON c.id = m.container_id
           WHERE c.account_id = ?1)`,
    )
    .run(accountId, JSON.stringify(personIds.map(toPersonKey)));
  return forgotten.changes > 0;
}

/**
 * Stores who is in a conversation, and returns whether that changed. Nobody is taken out by a list
 * that was cut short.
 */
export function saveChatMembers(
  db: DatabaseSync,
  containerId: string,
  {
    personIds,
    isComplete,
  }: { readonly personIds: ReadonlyArray<string>; readonly isComplete: boolean },
): boolean {
  const keys = JSON.stringify([...new Set(personIds.map(toPersonKey))]);
  const left = db
    .prepare(
      `DELETE FROM chat_members
       WHERE container_id = ? AND ? = 1 AND person_key NOT IN (SELECT value FROM json_each(?))`,
    )
    .run(containerId, isComplete ? 1 : 0, keys);
  const joined = db
    .prepare(`INSERT OR IGNORE INTO chat_members SELECT ?, value FROM json_each(?)`)
    .run(containerId, keys);
  return Number(left.changes) + Number(joined.changes) > 0;
}

/** Lists who is in a conversation as last read. */
export function listChatMemberKeys(db: DatabaseSync, containerId: string): ReadonlyArray<string> {
  return sqlAll<{ readonly person_key: string }>(
    db,
    `SELECT person_key FROM chat_members WHERE container_id = ?`,
    containerId,
  ).map((row) => row.person_key);
}

/** Reads what people are called in one chat, by their key, from whatever Airdust stored of them. */
export function readPersonNames(
  db: DatabaseSync,
  { accountId, chatId }: { readonly accountId: string; readonly chatId: string },
  personKeys: ReadonlyArray<string>,
): ReadonlyMap<string, string> {
  if (personKeys.length === 0) return new Map();
  const rows = sqlAll<{ readonly person: string; readonly name: string }>(
    db,
    `WITH wanted AS (SELECT DISTINCT value AS person FROM json_each(?3))
     SELECT person, coalesce(
       (SELECT nullif(name, '') FROM chat_people WHERE account_id = ?1 AND person_key = person),
       (SELECT display_name FROM identity_endpoints
        WHERE account_id = ?1 AND lower(value_norm) = person AND display_name NOT IN ('', ?5) LIMIT 1),
       (SELECT sender_name FROM items
        WHERE container_id = ?2 AND sender_name NOT IN ('', ?4)
          AND substr('/' || lower(sender_subject_id), -length(person) - 1) = '/' || person
        ORDER BY created_at DESC LIMIT 1)
     ) AS name FROM wanted WHERE name IS NOT NULL`,
    accountId,
    chatId,
    JSON.stringify(personKeys),
    UNNAMED_PERSON,
    UNNAMED_CHAT.direct,
  );
  return new Map(rows.map(({ person, name }) => [person, name]));
}
