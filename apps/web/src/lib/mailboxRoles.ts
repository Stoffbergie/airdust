import type { MailFolderKind } from "./workspaceTypes.ts";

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
