import {
  Archive,
  CheckCircle2,
  Clock,
  FileEdit,
  Folder,
  Inbox,
  Pencil,
  Send,
  Settings,
  ShieldAlert,
  Trash2,
} from "lucide-react";

import type {
  AccountSummary,
  MailFolderKind,
  MailFolderSelection,
  MailFolderSummary,
} from "../lib/workspaceTypes.ts";
import { ContextMenu } from "./ui/context-menu.tsx";
import type { MenuEntry } from "./ui/menu-entry.tsx";

const MAILBOX_ROLES: ReadonlyArray<{ readonly role: MailFolderKind; readonly label: string }> = [
  { role: "snoozed", label: "Snoozed" },
  { role: "settled", label: "Settled" },
  { role: "drafts", label: "Drafts" },
  { role: "sent", label: "Sent" },
  { role: "archive", label: "Archive" },
  { role: "junk", label: "Junk" },
  { role: "trash", label: "Trash" },
];

function mailboxIcon(role: MailFolderKind) {
  switch (role) {
    case "inbox":
      return <Inbox size={13.5} strokeWidth={1.9} />;
    case "snoozed":
      return <Clock size={13.5} strokeWidth={1.9} />;
    case "settled":
      return <CheckCircle2 size={13.5} strokeWidth={1.9} />;
    case "drafts":
      return <FileEdit size={13.5} strokeWidth={1.9} />;
    case "sent":
      return <Send size={13.5} strokeWidth={1.9} />;
    case "archive":
      return <Archive size={13.5} strokeWidth={1.9} />;
    case "junk":
      return <ShieldAlert size={13.5} strokeWidth={1.9} />;
    case "trash":
      return <Trash2 size={13.5} strokeWidth={1.9} />;
    case "mailbox":
      return <Folder size={13.5} strokeWidth={1.9} />;
  }
}

function describeCount(count: number): string | undefined {
  return count > 0 ? String(count) : undefined;
}

function countForRole(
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

/** Active context menu target for sidebar accounts or the Inbox section row. */
export type SidebarMenuState =
  | {
      readonly kind: "account";
      readonly account: AccountSummary;
      readonly x: number;
      readonly y: number;
    }
  | { readonly kind: "inbox"; readonly x: number; readonly y: number };

interface SidebarContextMenuProps {
  readonly menu: SidebarMenuState;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly snoozedCount: number;
  readonly settledCount: number;
  readonly onSelectAccountInbox: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onStartRename?: ((accountId: string) => void) | undefined;
  readonly onOpenMailSettings: () => void;
  readonly onClose: () => void;
}

function buildCustomFolderMenuItems(
  account: AccountSummary,
  mailFolders: ReadonlyArray<MailFolderSummary>,
  onSelectMailFolder: (selection: MailFolderSelection) => void,
): Array<MenuEntry> {
  const customFolders = mailFolders.filter(
    (f) => f.accountId === account.id && f.role === "mailbox" && f.totalCount > 0,
  );
  if (customFolders.length === 0) return [];
  return [
    { type: "separator", id: "sep-folders" },
    { type: "label", id: "lbl-folders", label: "Folders" },
    ...customFolders.map((folder): MenuEntry => ({
      type: "item",
      id: `folder-${folder.id}`,
      label: folder.name,
      icon: mailboxIcon("mailbox"),
      note: describeCount(folder.totalCount),
      onSelect: () =>
        onSelectMailFolder({
          role: "mailbox",
          label: folder.name,
          accountId: account.id,
          folderId: folder.id,
        }),
    })),
  ];
}

function buildAccountMenuItems(props: {
  readonly account: AccountSummary;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly onSelectAccountInbox: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onStartRename?: ((accountId: string) => void) | undefined;
  readonly onOpenMailSettings: () => void;
}): Array<MenuEntry> {
  const { account } = props;
  const accountLabel = account.label || account.address;
  const items: Array<MenuEntry> = [
    { type: "label", id: "hdr", label: accountLabel },
    {
      type: "item",
      id: "inbox",
      label: "Inbox",
      icon: mailboxIcon("inbox"),
      onSelect: () => props.onSelectAccountInbox(account.id),
    },
    ...MAILBOX_ROLES.map((mb): MenuEntry => ({
      type: "item",
      id: mb.role,
      label: mb.label,
      icon: mailboxIcon(mb.role),
      note:
        mb.role === "snoozed" || mb.role === "settled"
          ? undefined
          : describeCount(countForRole(props.mailFolders, mb.role, account.id)),
      onSelect: () =>
        props.onSelectMailFolder({
          role: mb.role,
          label: `${mb.label} · ${accountLabel}`,
          accountId: account.id,
        }),
    })),
    ...buildCustomFolderMenuItems(account, props.mailFolders, props.onSelectMailFolder),
    { type: "separator", id: "sep-actions" },
  ];
  if (props.onStartRename !== undefined) {
    const startRename = props.onStartRename;
    items.push({
      type: "item",
      id: "rename",
      label: "Rename account",
      icon: <Pencil size={13.5} strokeWidth={1.9} />,
      onSelect: () => startRename(account.id),
    });
  }
  items.push({
    type: "item",
    id: "configure",
    label: "Account settings…",
    icon: <Settings size={13.5} strokeWidth={1.9} />,
    onSelect: props.onOpenMailSettings,
  });
  return items;
}

function buildInboxMenuItems(props: {
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly snoozedCount: number;
  readonly settledCount: number;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
}): Array<MenuEntry> {
  const items: Array<MenuEntry> = [{ type: "label", id: "hdr", label: "All mailboxes" }];
  for (const mb of MAILBOX_ROLES) {
    let count = countForRole(props.mailFolders, mb.role);
    if (mb.role === "snoozed") count = props.snoozedCount;
    if (mb.role === "settled") count = props.settledCount;
    items.push({
      type: "item",
      id: mb.role,
      label: mb.label,
      icon: mailboxIcon(mb.role),
      note: describeCount(count),
      onSelect: () => props.onSelectMailFolder({ role: mb.role, label: mb.label }),
    });
  }
  return items;
}

/** Right-click context menu for sidebar mail accounts and global Inbox mailboxes. */
export function SidebarContextMenu(props: SidebarContextMenuProps) {
  const items =
    props.menu.kind === "account"
      ? buildAccountMenuItems({
          account: props.menu.account,
          mailFolders: props.mailFolders,
          onSelectAccountInbox: props.onSelectAccountInbox,
          onSelectMailFolder: props.onSelectMailFolder,
          onStartRename: props.onStartRename,
          onOpenMailSettings: props.onOpenMailSettings,
        })
      : buildInboxMenuItems({
          mailFolders: props.mailFolders,
          snoozedCount: props.snoozedCount,
          settledCount: props.settledCount,
          onSelectMailFolder: props.onSelectMailFolder,
        });

  return (
    <ContextMenu
      x={props.menu.x}
      y={props.menu.y}
      ariaLabel={props.menu.kind === "account" ? "Account mailboxes" : "All mailboxes"}
      items={items}
      onClose={props.onClose}
    />
  );
}
