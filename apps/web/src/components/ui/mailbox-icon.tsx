import type { MailFolderKind } from "../../lib/workspaceTypes.ts";
import { Icon, type IconName } from "./icon.tsx";

const ICONS: Readonly<Record<MailFolderKind, IconName>> = {
  inbox: "inbox",
  snoozed: "clock",
  settled: "check",
  drafts: "pen",
  sent: "send",
  archive: "archive",
  junk: "shield-alert",
  trash: "trash",
  mailbox: "folder",
};

/** The icon of a kind of mailbox. */
export function MailboxIcon({ kind }: { readonly kind: MailFolderKind }) {
  return <Icon name={ICONS[kind]} size="small" />;
}
