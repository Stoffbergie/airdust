import { countMailboxRole, MAILBOX_ROLES } from "../../modules/mail/folders/mailboxRoles.ts";
import { Icon } from "../../ui/icons/icon.tsx";
import { MailboxIcon } from "../../ui/icons/mailbox-icon.tsx";
import { ContextMenu } from "../../ui/popups/context-menu.tsx";
import type { MenuEntry } from "../../ui/popups/menu-entry.tsx";
import type {
  AccountSummary,
  MailFolderKind,
  MailFolderSelection,
  MailFolderSummary,
} from "../../workspace/workspaceTypes.ts";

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
  readonly mailByAccount?: Readonly<Record<string, number>> | undefined;
  readonly snoozedCount: number;
  readonly settledCount: number;
  readonly showAccountFolders?: boolean | undefined;
  readonly onSelectAccountInbox?: ((accountId: string) => void) | undefined;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onStartRename: (accountId: string) => void;
  readonly onOpenMailSettings: () => void;
  readonly onClose: () => void;
}

function describeCount(count: number): string | undefined {
  return count > 0 ? String(count) : undefined;
}

function buildCustomAccountFolderItems(
  account: AccountSummary,
  accountLabel: string,
  props: SidebarContextMenuProps,
): Array<MenuEntry> {
  const customFolders = props.mailFolders.filter(
    (folder) =>
      folder.accountId === account.id && folder.role === "mailbox" && folder.totalCount > 0,
  );
  if (customFolders.length === 0) return [];
  return [
    { type: "separator", id: "sep-folders" },
    { type: "label", id: "lbl-folders", label: "Folders" },
    ...customFolders.map((folder): MenuEntry => ({
      type: "item",
      id: `folder-${folder.id}`,
      label: folder.name,
      icon: <MailboxIcon kind="mailbox" />,
      note: describeCount(folder.totalCount),
      onSelect: () =>
        props.onSelectMailFolder({
          role: "mailbox",
          label: `${folder.name} · ${accountLabel}`,
          accountId: account.id,
          folderId: folder.id,
        }),
    })),
  ];
}

function buildAccountFolderItems(
  account: AccountSummary,
  props: SidebarContextMenuProps,
): Array<MenuEntry> {
  const accountLabel = account.label || account.address;
  const inboxCount = props.mailByAccount?.[account.id] ?? 0;
  return [
    { type: "label", id: "hdr", label: accountLabel },
    {
      type: "item",
      id: "inbox",
      label: "Inbox",
      icon: <MailboxIcon kind="inbox" />,
      note: describeCount(inboxCount),
      onSelect: () => props.onSelectAccountInbox?.(account.id),
    },
    ...MAILBOX_ROLES.map(({ role, label }): MenuEntry => {
      const count =
        role === "snoozed" || role === "settled"
          ? 0
          : countMailboxRole(props.mailFolders, role, account.id);
      return {
        type: "item",
        id: role,
        label,
        icon: <MailboxIcon kind={role} />,
        note: describeCount(count),
        onSelect: () =>
          props.onSelectMailFolder({
            role,
            label: `${label} · ${accountLabel}`,
            accountId: account.id,
          }),
      };
    }),
    ...buildCustomAccountFolderItems(account, accountLabel, props),
    { type: "separator", id: "sep-actions" },
  ];
}

function buildAccountMenuItems(
  account: AccountSummary,
  props: SidebarContextMenuProps,
): Array<MenuEntry> {
  const folderItems =
    props.showAccountFolders === true ? buildAccountFolderItems(account, props) : [];
  return [
    ...folderItems,
    {
      type: "item",
      id: "rename",
      label: "Rename",
      icon: <Icon name="pen" />,
      onSelect: () => props.onStartRename(account.id),
    },
    {
      type: "item",
      id: "configure",
      label: "Account settings",
      icon: <Icon name="settings" />,
      onSelect: props.onOpenMailSettings,
    },
  ];
}

function countInbox(role: MailFolderKind, props: SidebarContextMenuProps): number {
  if (role === "snoozed") return props.snoozedCount;
  if (role === "settled") return props.settledCount;
  return countMailboxRole(props.mailFolders, role);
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
        note: describeCount(count),
        onSelect: () => props.onSelectMailFolder({ role, label }),
      };
    }),
  ];
}

/** Right-click menu of a mail account in the sidebar, or of the Inbox with all mailboxes. */
export function SidebarContextMenu(props: SidebarContextMenuProps) {
  const { menu } = props;
  const isAccount = menu.kind === "account";
  let ariaLabel = "All mailboxes";
  if (isAccount) ariaLabel = props.showAccountFolders === true ? "Account mailboxes" : "Account";
  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      ariaLabel={ariaLabel}
      items={isAccount ? buildAccountMenuItems(menu.account, props) : buildInboxMenuItems(props)}
      onClose={props.onClose}
    />
  );
}
