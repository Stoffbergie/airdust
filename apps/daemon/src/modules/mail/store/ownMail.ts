import type { DatabaseSync } from "node:sqlite";

import type { MailPerson } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";

/**
 * The addresses of one mail account, or of all of them, and their aliases, in lower case. Leaves
 * out an address that is only a guess, as it can belong to a list or to someone else. An accented
 * capital, which SQLite does not lower, is in it both ways.
 */
export function queryOwnMailAddresses(db: DatabaseSync, accountId?: string): ReadonlySet<string> {
  const rows = sqlAll<{ readonly address: string }>(
    db,
    `WITH mine AS (SELECT address, meta_json FROM accounts
                   WHERE source = 'mail' AND id = coalesce(?, id))
     SELECT lower(address) AS address FROM mine
     WHERE address != '' AND json_extract(meta_json, '$.isAddressGuessed') IS NOT 1
     UNION
     SELECT lower(alias.value) FROM mine, json_each(mine.meta_json, '$.aliases') AS alias`,
    accountId ?? null,
  );
  return new Set(rows.flatMap(({ address }) => [address, address.toLowerCase()]));
}

/**
 * Whose mail it is, as seen from the account whose conversation it is in. A mail from one of the
 * account's own addresses that Apple Mail does not have among its sent mail may be a website or
 * another program writing in my name.
 */
export type MailAuthor = "sent" | "this-account" | "other-account" | "someone-else";

/** Works out whose mail it is from where Apple Mail keeps it and the address it came from. */
export function resolveMailAuthor(
  mail: { readonly senderEmail: string; readonly inSent: boolean },
  accountAddresses: ReadonlySet<string>,
  ownAddresses: ReadonlySet<string>,
): MailAuthor {
  const sender = mail.senderEmail.toLowerCase();
  if (mail.inSent) return "sent";
  if (accountAddresses.has(sender)) return "this-account";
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

/** Writes somebody as `Name <address>`, or as the bare address when that is all there is. */
export function writeMailPerson({ name, email }: MailPerson): string {
  return name === email ? email : `${name} <${email}>`;
}
