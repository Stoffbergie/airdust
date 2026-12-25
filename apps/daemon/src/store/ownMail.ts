import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "./queryRows.ts";

/** The addresses of every mail account and their aliases, in lower case. */
export function queryOwnMailAddresses(db: DatabaseSync): ReadonlySet<string> {
  const rows = sqlAll<{ readonly address: string }>(
    db,
    `SELECT lower(address) AS address FROM accounts WHERE source = 'mail' AND address != ''
     UNION
     SELECT lower(alias.value) FROM accounts, json_each(accounts.meta_json, '$.aliases') AS alias
     WHERE source = 'mail'`,
  );
  return new Set(rows.map((row) => row.address));
}

/**
 * Whose mail it is, as seen from the account whose conversation it is in. A mail from the account's
 * own address that Apple Mail does not have among its sent mail may be a website or another program
 * writing in my name.
 */
export type MailAuthor = "sent" | "this-account" | "other-account" | "someone-else";

/** Works out whose mail it is from where Apple Mail keeps it and the address it came from. */
export function resolveMailAuthor(
  mail: { readonly senderEmail: string; readonly inSent: boolean },
  accountAddress: string,
  ownAddresses: ReadonlySet<string>,
): MailAuthor {
  const sender = mail.senderEmail.toLowerCase();
  if (mail.inSent) return "sent";
  if (sender === accountAddress.toLowerCase()) return "this-account";
  return ownAddresses.has(sender) ? "other-account" : "someone-else";
}

/**
 * Picks the message of a conversation, oldest first, that Reply and Forward act on: the newest from
 * someone else or from a form that names someone else, else the newest from another account of
 * mine, else the newest.
 */
export function pickMailToAnswer<T extends { readonly author: MailAuthor }>(
  mails: ReadonlyArray<T>,
  isFormForMe: (mail: T) => boolean,
): T | undefined {
  return (
    mails.findLast((mail) => mail.author === "someone-else" || isFormForMe(mail)) ??
    mails.findLast((mail) => mail.author === "other-account") ??
    mails.at(-1)
  );
}
