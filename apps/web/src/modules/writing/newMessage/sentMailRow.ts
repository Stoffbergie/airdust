import { useEffect } from "react";

// @effect-diagnostics globalDate:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { UnsentMailView } from "@airdust/contracts";
import { type MailAddress, parseMailAddresses } from "@airdust/shared/mail/mailAddresses";

import { showFailure } from "../../../window/notices.ts";
import {
  endRowNotice,
  type ListedRow,
  readListFromTop,
  type ShownList,
  showRowNotice,
} from "../../../window/rowNotices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { describeHeldMail } from "../../mail/reply/heldMailActions.ts";
import { initialsOf } from "../../people/initials.ts";

const SHOWN_MS = 3_000;

interface SentMail {
  readonly outboxId: string;
  readonly accountId: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
}

/** What the inbox says about each mail that failed, by its outbox id. */
const failedRows = new Map<string, string>();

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

async function sendAgain(outboxId: string): Promise<void> {
  try {
    await callDaemonRpc("outbox.send", { outboxId });
  } catch (err) {
    showFailure(err, "Could not send this message");
  }
}

const toRowId = (outboxId: string) => `sent:${outboxId}`;

function buildRow(
  mail: Pick<SentMail, "outboxId" | "accountId" | "subject">,
  people: ReadonlyArray<MailAddress>,
  rows: ReadonlyArray<ListedRow>,
): InboxItem {
  const { outboxId, accountId, subject } = mail;
  return {
    ...findPicture(rows, people[0]),
    id: toRowId(outboxId),
    kind: "mail",
    source: "mail",
    accountId,
    account: "",
    group: "New",
    sender: nameRecipients(people),
    senderEmail: people[0]?.address,
    title: subject,
    snippet: "",
    time: "",
    arrivedAt: Date.now(),
    unread: false,
    flagged: false,
    rev: 0,
  };
}

/** Reads the people back from a line such as "To ann@x.co · Cc bo@x.co". */
function readRecipients(recipients: string): ReadonlyArray<MailAddress> {
  return recipients
    .split(" · ")
    .flatMap((list) => parseMailAddresses(list.replace(/^(?:To|Cc|Bcc) /, "")).addresses);
}

/** Says on top of the list which new mails did not go out, until they do. */
function showFailedMail(unsent: ReadonlyArray<UnsentMailView>, list: ShownList): void {
  const failed = unsent.filter(({ kind, state }) => kind === "new" && state === "failed");
  const ids = new Set(failed.map(({ id }) => id));
  for (const outboxId of failedRows.keys()) {
    if (ids.has(outboxId)) continue;
    failedRows.delete(outboxId);
    endRowNotice(toRowId(outboxId));
  }
  for (const { id: outboxId, state, reason, recipients, subject } of failed.toReversed()) {
    const text = ["Not sent.", describeHeldMail(state, reason)].filter(Boolean).join(" ");
    const shown = `${list.name} ${text}`;
    if (failedRows.get(outboxId) === shown) continue;
    failedRows.set(outboxId, shown);
    const mail = { outboxId, accountId: "", subject };
    const item = buildRow(mail, readRecipients(recipients), list.rows);
    const tryAgain = () => sendAgain(outboxId);
    showRowNotice({ item, name: item.sender, text, lastsMs: Infinity, list, tryAgain });
  }
}

/** Keeps the new mails that did not go out on top of the inbox they belong in. */
export function useFailedMailRows(ws: {
  readonly inboxListKey: string;
  readonly visibleInboxItems: ReadonlyArray<InboxItem>;
  readonly accounts: ReadonlyArray<{ readonly id: string; readonly address: string }>;
  readonly snapshot: { readonly unsentMail?: ReadonlyArray<UnsentMailView> | undefined } | null;
}): void {
  const { inboxListKey: name, visibleInboxItems: rows, accounts } = ws;
  const unsentMail = ws.snapshot?.unsentMail;
  useEffect(() => {
    if (unsentMail === undefined || !name.startsWith("inbox:")) return;
    const account = accounts.find(({ id }) => name === `inbox:${id}`);
    const isShown = (mail: UnsentMailView) =>
      name === "inbox:" || mail.accountAddress === account?.address;
    showFailedMail(unsentMail.filter(isShown), { name, rows });
  }, [name, rows, accounts, unsentMail]);
}

/**
 * Shows a mail that was just sent on top of the inbox for a moment. Returns whether the top of an
 * inbox it belongs in is in sight.
 */
export function showSentMail(mail: SentMail): boolean {
  const list = readListFromTop("inbox:") ?? readListFromTop(`inbox:${mail.accountId}`);
  if (list === undefined) return false;
  const people = [mail.to, mail.cc, mail.bcc].flatMap((raw) => parseMailAddresses(raw).addresses);
  const item = buildRow(mail, people, list.rows);
  showRowNotice({ item, name: item.sender, text: "Sent", lastsMs: SHOWN_MS, list });
  return true;
}
