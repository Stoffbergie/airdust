import { PenLine, Settings } from "lucide-react";

import { MAILBOX_ROLES } from "../lib/mailboxRoles.ts";
import type {
  AccountSummary,
  MailFolderKind,
  MailFolderSelection,
  MailFolderSummary,
} from "../lib/workspaceTypes.ts";
import { ContextMenu } from "./ui/context-menu.tsx";
import { MailboxIcon } from "./ui/mailbox-icon.tsx";
import type { MenuEntry } from "./ui/menu-entry.tsx";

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
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onStartRename: (accountId: string) => void;
  readonly onOpenMailSettings: () => void;
  readonly onClose: () => void;
}

function buildAccountMenuItems(
  account: AccountSummary,
  props: SidebarContextMenuProps,
): Array<MenuEntry> {
  return [
    {
      type: "item",
      id: "rename",
      label: "Rename",
      icon: <PenLine size={15} strokeWidth={1.8} />,
      onSelect: () => props.onStartRename(account.id),
    },
    {
      type: "item",
      id: "configure",
      label: "Account settings",
      icon: <Settings size={15} strokeWidth={1.8} />,
      onSelect: props.onOpenMailSettings,
    },
  ];
}

function countInbox(role: MailFolderKind, props: SidebarContextMenuProps): number {
  if (role === "snoozed") return props.snoozedCount;
  if (role === "settled") return props.settledCount;
  return props.mailFolders
    .filter((folder) => folder.role === role)
    .reduce((total, folder) => total + folder.totalCount, 0);
}

function buildInboxMenuItems(props: SidebarContextMenuProps): Array<MenuEntry> {
  return [
    { type: "label", id: "hdr", label: "All mailboxes" },
    ...MAILBOX_ROLES.map(({ role, label }): MenuEntry => {
      const count = countInbox(role, props);
      return {
        type: "item",
        id: role,
        label,
        icon: <MailboxIcon kind={role} />,
        note: count > 0 ? String(count) : undefined,
        onSelect: () => props.onSelectMailFolder({ role, label }),
      };
    }),
  ];
}

/** Right-click menu of a mail account in the sidebar, or of the Inbox with all mailboxes. */
export function SidebarContextMenu(props: SidebarContextMenuProps) {
  const { menu } = props;
  const isAccount = menu.kind === "account";
  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      ariaLabel={isAccount ? "Account" : "All mailboxes"}
      items={isAccount ? buildAccountMenuItems(menu.account, props) : buildInboxMenuItems(props)}
      onClose={props.onClose}
    />
  );
}
