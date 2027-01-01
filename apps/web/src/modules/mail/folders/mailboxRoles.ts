import type { MailFolderKind, MailFolderSummary } from "../../../workspace/workspaceTypes.ts";

/** The mailboxes every mail account has beside its inbox, in the order they are shown. */
export const MAILBOX_ROLES: ReadonlyArray<{
  readonly role: MailFolderKind;
  readonly label: string;
}> = [
  { role: "snoozed", label: "Snoozed" },
  { role: "settled", label: "Settled" },
  { role: "drafts", label: "Drafts" },
  { role: "sent", label: "Sent" },
  { role: "archive", label: "Archive" },
  { role: "junk", label: "Junk" },
  { role: "trash", label: "Trash" },
];

/** Sums the stored message totals for one mailbox role across one account or all accounts. */
export function countMailboxRole(
  folders: ReadonlyArray<MailFolderSummary>,
  role: MailFolderKind,
  accountId?: string,
): number {
  let total = 0;
  for (const folder of folders) {
    if (folder.role !== role) continue;
    if (accountId !== undefined && folder.accountId !== accountId) continue;
    total += folder.totalCount;
  }
  return total;
}
