import { memo } from "react";

import { countMailboxRole, MAILBOX_ROLES } from "../../modules/mail/folders/mailboxRoles.ts";
import { MailboxIcon } from "../../ui/icons/mailbox-icon.tsx";
import type {
  AccountSummary,
  MailFolderSelection,
  MailFolderSummary,
} from "../../workspace/workspaceTypes.ts";

function listFolders(
  account: AccountSummary,
  name: string,
  mailFolders: ReadonlyArray<MailFolderSummary>,
): ReadonlyArray<
  MailFolderSelection & { readonly name: string; readonly count: number | undefined }
> {
  return [
    ...MAILBOX_ROLES.map(({ role, label }) => ({
      role,
      name: label,
      label: `${label} · ${name}`,
      accountId: account.id,
      count:
        role === "snoozed" || role === "settled"
          ? undefined
          : countMailboxRole(mailFolders, role, account.id),
    })),
    ...mailFolders
      .filter((f) => f.accountId === account.id && f.role === "mailbox" && f.totalCount > 0)
      .map((folder) => ({
        role: folder.role,
        name: folder.name,
        label: `${folder.name} · ${name}`,
        accountId: account.id,
        folderId: folder.id,
        count: folder.totalCount,
      })),
  ];
}

function FolderRow(props: {
  readonly kind: MailFolderSelection["role"];
  readonly name: string;
  readonly isCurrent: boolean;
  readonly count?: number | undefined;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onSelect}
      aria-current={props.isCurrent ? "page" : undefined}
      title={props.name}
      className={`airdust-sidebar-item flex h-[27px] w-full shrink-0 cursor-pointer items-center gap-[9px] rounded-[7px] pr-2.5 pl-8 text-left text-[12.5px] ${
        props.isCurrent
          ? "bg-[var(--sidebar-hover)] font-semibold text-[var(--sidebar-ink-active)]"
          : "text-[var(--sidebar-ink)]"
      }`}
    >
      <span className="inline-flex text-[var(--sidebar-muted)]">
        <MailboxIcon kind={props.kind} isOpen={props.isCurrent} />
      </span>
      <span className="truncate">{props.name}</span>
      {props.count !== undefined && props.count > 0 && (
        <span className="ml-auto text-[11.5px] font-normal text-[var(--sidebar-muted)] tabular-nums">
          {props.count}
        </span>
      )}
    </button>
  );
}

interface MailboxRowsProps {
  readonly account: AccountSummary;
  readonly accountName: string;
  readonly inboxCount: number;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly isCurrent: boolean;
  readonly currentFolder: MailFolderSelection | null;
  readonly onSelectInbox: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
}

const MailboxRows = memo(function MailboxRows(props: MailboxRowsProps) {
  const { account, isCurrent, currentFolder } = props;
  return (
    <div className="airdust-fold-in relative flex min-h-0 flex-col overflow-hidden">
      <FolderRow
        kind="inbox"
        name="Inbox"
        isCurrent={isCurrent && currentFolder === null}
        count={props.inboxCount}
        onSelect={() => props.onSelectInbox(account.id)}
      />
      {listFolders(account, props.accountName, props.mailFolders).map(
        ({ name, count, ...selection }) => (
          <FolderRow
            key={selection.folderId ?? selection.role}
            kind={selection.role}
            name={name}
            count={count}
            isCurrent={
              isCurrent &&
              currentFolder?.role === selection.role &&
              currentFolder.folderId === selection.folderId
            }
            onSelect={() => props.onSelectMailFolder(selection)}
          />
        ),
      )}
      <div className="h-1.5 shrink-0" />
    </div>
  );
});

/** The mailboxes of one account, under its name in the sidebar. */
export function SidebarAccountFolders({
  id,
  isOpen,
  ...rows
}: MailboxRowsProps & { readonly id: string; readonly isOpen: boolean }) {
  return (
    <div
      id={id}
      className="airdust-account-folders"
      data-open={isOpen}
      inert={!isOpen || undefined}
      aria-hidden={!isOpen || undefined}
    >
      <MailboxRows {...rows} />
    </div>
  );
}
