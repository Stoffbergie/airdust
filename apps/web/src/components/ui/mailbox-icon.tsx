import {
  Archive,
  Check,
  Clock,
  Folder,
  Inbox,
  type LucideIcon,
  PenLine,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";

import type { MailFolderKind } from "../../lib/workspaceTypes.ts";

const ICONS: Readonly<Record<MailFolderKind, LucideIcon>> = {
  inbox: Inbox,
  snoozed: Clock,
  settled: Check,
  drafts: PenLine,
  sent: Send,
  archive: Archive,
  junk: ShieldAlert,
  trash: Trash2,
  mailbox: Folder,
};

/** The icon of a kind of mailbox. */
export function MailboxIcon({ kind }: { readonly kind: MailFolderKind }) {
  const Icon = ICONS[kind];
  return <Icon size={14} strokeWidth={1.8} className="shrink-0" />;
}
