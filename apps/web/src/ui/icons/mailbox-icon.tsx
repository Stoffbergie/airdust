import type { MailFolderKind } from "../../workspace/workspaceTypes.ts";
import { Icon, type FillableIconName } from "./icon.tsx";

const ICONS: Readonly<Record<MailFolderKind, FillableIconName>> = {
  inbox: "inbox",
  snoozed: "clock",
  settled: "check-circle",
  drafts: "pen",
  sent: "send",
  archive: "archive",
  junk: "shield-alert",
  trash: "trash",
  mailbox: "folder",
};

/** The icon of a kind of mailbox, filled while that mailbox is open. */
export function MailboxIcon({
  kind,
  isOpen = false,
}: {
  readonly kind: MailFolderKind;
  readonly isOpen?: boolean;
}) {
  return <Icon name={ICONS[kind]} size="small" filled={isOpen} />;
}
