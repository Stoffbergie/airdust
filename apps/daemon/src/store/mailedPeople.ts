import type { DatabaseSync } from "node:sqlite";

import type { MailedPerson } from "@airdust/contracts";

import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll } from "./queryRows.ts";

const MAX_RECENT_MAILS = 5000;

/**
 * Lists who wrote in the mail conversations I wrote in too, with when I last did. Somebody who only
 * sends me mail, such as a newsletter, is not in it.
 */
export function queryMailedPeople(db: DatabaseSync): Array<MailedPerson> {
  const own = JSON.stringify([...queryOwnMailAddresses(db)]);
  return sqlAll<{ readonly email: string; readonly last_ms: number }>(
    db,
    `WITH own AS (SELECT value AS address FROM json_each(?)),
     recent AS (
       SELECT i.thread_id, i.created_at, lower(i.sender_email) AS sender
       FROM items i JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
       WHERE i.source = 'mail' ORDER BY i.created_at DESC LIMIT ?
     ),
     mine AS (
       SELECT thread_id, MAX(created_at) AS last_ms FROM recent
       WHERE sender IN (SELECT address FROM own) GROUP BY thread_id
     )
     SELECT lower(i.sender_email) AS email, MAX(mine.last_ms) AS last_ms
     FROM mine JOIN items i ON i.thread_id = mine.thread_id
     WHERE i.source = 'mail' AND i.sender_email LIKE '%_@_%'
       AND lower(i.sender_email) NOT IN (SELECT address FROM own)
     GROUP BY lower(i.sender_email)`,
    own,
    MAX_RECENT_MAILS,
  ).map(({ email, last_ms: lastAtMs }) => ({ email, lastAtMs }));
}
