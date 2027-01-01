import type { DatabaseSync } from "node:sqlite";

import type { MailedPerson } from "@airdust/contracts";
import { isUnreadAddress, nameMailbox } from "@airdust/shared/mail/automaticMail";

import { decodeMimeHeaderWord } from "../../../formats/mimeHeaderWords.ts";
import { sqlAll } from "../../../store/queryRows.ts";
import { queryOwnMailAddresses } from "../store/ownMail.ts";
import { listPeopleWrittenTo } from "./peopleWrittenTo.ts";

/** Whether a mail to this address is only read by a program. */
function isMachineAddress(email: string): boolean {
  return isUnreadAddress(email) || /unsubscribe.*@/.test(email);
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
    const lastAtMs = sentTo.sentAtMs;
    const known = byEmail.get(email);
    if (known !== undefined && known.lastAtMs >= lastAtMs) continue;
    const name = nameMailbox(decodeMimeHeaderWord(sentTo.name), email);
    byEmail.set(email, { name, email, lastAtMs });
  }
  return [...byEmail.values()];
}
