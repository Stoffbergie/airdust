// @effect-diagnostics globalDate:off
import { type MailAddress, parseMailAddresses } from "@airdust/shared/mailAddresses";

import { initialsOf } from "./initials.ts";
import { type ListedRow, readListFromTop, showRowNotice } from "./rowNotices.ts";
import type { InboxItem } from "./workspaceTypes.ts";

interface SendingMail {
  readonly outboxId: string;
  readonly sendsAt: number;
  readonly accountId: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
}

function nameRecipients(people: ReadonlyArray<MailAddress>): string {
  const [first] = people;
  if (first === undefined) return "New email";
  const name = first.name || first.address;
  if (people.length === 1) return name;
  const others = people.length - 1;
  return `${name} and ${String(others)} ${others === 1 ? "other" : "others"}`;
}

/** Finds the picture that a row of the same person has. */
function findPicture(rows: ReadonlyArray<ListedRow>, person: MailAddress | undefined) {
  const address = person?.address.toLowerCase();
  const known = (rows as ReadonlyArray<InboxItem>).find(
    ({ kind, senderEmail }) => kind === "mail" && senderEmail?.toLowerCase() === address,
  );
  return {
    initials: known?.initials ?? initialsOf(person?.name || person?.address || ""),
    tint: known?.tint,
    avatarUrl: known?.avatarUrl,
  };
}

/**
 * Shows a mail that is about to go out on top of the inbox, with its Undo. Returns whether the top
 * of an inbox it belongs in is in sight.
 */
export function showSendingMail(mail: SendingMail, undo: () => Promise<boolean>): boolean {
  const { outboxId, sendsAt, accountId, subject } = mail;
  const list = readListFromTop("inbox:") ?? readListFromTop(`inbox:${accountId}`);
  if (list === undefined) return false;
  const people = [mail.to, mail.cc, mail.bcc].flatMap((raw) => parseMailAddresses(raw).addresses);
  const name = nameRecipients(people);
  const item: InboxItem = {
    ...findPicture(list.rows, people[0]),
    id: `sending:${outboxId}`,
    kind: "mail",
    source: "mail",
    accountId,
    account: "",
    group: "Today",
    sender: name,
    senderEmail: people[0]?.address,
    title: subject,
    snippet: "",
    time: "",
    arrivedAt: Date.now(),
    unread: false,
    flagged: false,
    rev: 0,
  };
  showRowNotice({ item, name, text: "Sending", sendsAt, outboxId, list, undo });
  return true;
}
