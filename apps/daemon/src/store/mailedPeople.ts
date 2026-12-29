import type { DatabaseSync } from "node:sqlite";

import type { MailedPerson } from "@airdust/contracts";
import { isUnreadAddress, nameMailbox } from "@airdust/shared/automaticMail";

import { decodeMimeHeaderWord } from "../adapters/mail/mailSyncHelpers.ts";
import { listPeopleWrittenTo } from "../adapters/mail/peopleWrittenTo.ts";
import { queryOwnMailAddresses } from "./ownMail.ts";
import { sqlAll } from "./queryRows.ts";

/** Whether a mail to this address is only read by a program. */
function isMachineAddress(email: string): boolean {
  return isUnreadAddress(email) || email.includes("unsubscribe");
}

/**
 * Lists who I wrote a mail to lately, with when I last did. Somebody who only sends me mail, such
 * as a newsletter, is not in it.
 */
export function queryMailedPeople(db: DatabaseSync): ReadonlyArray<MailedPerson> {
  const accounts = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM accounts WHERE source = 'mail' AND enabled = 1`,
  );
  const ownAddresses = queryOwnMailAddresses(db);
  const byEmail = new Map<string, MailedPerson>();
  for (const sentTo of listPeopleWrittenTo(new Set(accounts.map(({ id }) => id)))) {
    const email = sentTo.address.toLowerCase();
    if (ownAddresses.has(email) || isMachineAddress(email)) continue;
    const lastAtMs = sentTo.sentAtSeconds * 1000;
    const known = byEmail.get(email);
    if (known !== undefined && known.lastAtMs >= lastAtMs) continue;
    const name = nameMailbox(decodeMimeHeaderWord(sentTo.name), email);
    byEmail.set(email, { name, email, lastAtMs });
  }
  return [...byEmail.values()];
}
