import {
  Archive,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileEdit,
  Folder,
  Send,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import type {
  AccountSummary,
  MailFolderKind,
  MailFolderSelection,
  MailFolderSummary,
} from "../lib/workspaceTypes.ts";

interface SidebarMailboxesSectionProps {
  readonly activeMailFolder: MailFolderSelection | null;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly snoozedCount: number;
  readonly settledCount: number;
  readonly onSelectFolder: (selection: MailFolderSelection) => void;
}

interface BuiltinMailboxRow {
  readonly role: MailFolderKind;
  readonly label: string;
  readonly count: number;
}

function MailboxIcon({ role }: { readonly role: MailFolderKind }) {
  switch (role) {
    case "snoozed":
      return <Clock size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
    case "settled":
      return <CheckCircle2 size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
    case "drafts":
      return <FileEdit size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
    case "sent":
      return <Send size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
    case "archive":
      return <Archive size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
    case "junk":
      return <ShieldAlert size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
    case "trash":
      return <Trash2 size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
    case "inbox":
    case "mailbox":
      return <Folder size={14} strokeWidth={1.9} className="shrink-0 opacity-75" />;
  }
}

function sumRoleCount(folders: ReadonlyArray<MailFolderSummary>, role: MailFolderKind): number {
  let total = 0;
  for (const folder of folders) {
    if (folder.role === role) total += folder.totalCount;
  }
  return total;
}

function CustomFoldersDisclosure(props: {
  readonly customFolders: ReadonlyArray<MailFolderSummary>;
  readonly activeMailFolder: MailFolderSelection | null;
  readonly accountNameById: ReadonlyMap<string, string>;
  readonly onSelectFolder: (selection: MailFolderSelection) => void;
}) {
  const [foldersOpen, setFoldersOpen] = useState(false);
  if (props.customFolders.length === 0) return null;
  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setFoldersOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center gap-1 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)] hover:text-ink"
      >
        <ChevronRight
          size={12}
          strokeWidth={2.2}
          className={`transition-transform duration-150 ${foldersOpen ? "rotate-90" : ""}`}
        />
        <span>Folders</span>
        <span className="ml-auto text-[11px] tabular-nums">{props.customFolders.length}</span>
      </button>
      {foldersOpen && (
        <div className="flex flex-col gap-0.5">
          {props.customFolders.map((folder) => {
            const isActive = props.activeMailFolder?.folderId === folder.id;
            const acctLabel = props.accountNameById.get(folder.accountId);
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() =>
                  props.onSelectFolder({
                    role: "mailbox",
                    label: folder.name,
                    accountId: folder.accountId,
                    folderId: folder.id,
                  })
                }
                title={acctLabel ? `${folder.path} (${acctLabel})` : folder.path}
                className={`airdust-sidebar-item flex h-[27px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[12.5px] tracking-[-0.01em] ${
                  isActive
                    ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
                    : "font-medium text-[var(--sidebar-ink)]"
                }`}
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <Folder size={13} strokeWidth={1.85} className="shrink-0 opacity-70" />
                  <span className="truncate">{folder.name}</span>
                </span>
                <span className="text-[11px] text-[var(--sidebar-muted)] tabular-nums">
                  {folder.totalCount}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Sidebar Mailboxes (Snoozed, Settled, Drafts, Sent, Archive, Junk, Trash) + custom folders. */
export function SidebarMailboxesSection({
  activeMailFolder,
  mailFolders,
  mailAccounts,
  snoozedCount,
  settledCount,
  onSelectFolder,
}: SidebarMailboxesSectionProps) {
  const customFolders = mailFolders.filter((f) => f.role === "mailbox" && f.totalCount > 0);
  const accountNameById = new Map<string, string>(
    mailAccounts.map((acc) => [acc.id, acc.label || acc.address]),
  );
  const rows: ReadonlyArray<BuiltinMailboxRow> = [
    { role: "snoozed", label: "Snoozed", count: snoozedCount },
    { role: "settled", label: "Settled", count: settledCount },
    { role: "drafts", label: "Drafts", count: sumRoleCount(mailFolders, "drafts") },
    { role: "sent", label: "Sent", count: sumRoleCount(mailFolders, "sent") },
    { role: "archive", label: "Archive", count: sumRoleCount(mailFolders, "archive") },
    { role: "junk", label: "Junk", count: sumRoleCount(mailFolders, "junk") },
    { role: "trash", label: "Trash", count: sumRoleCount(mailFolders, "trash") },
  ];

  return (
    <>
      <div className="mt-5 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)]">
        Mailboxes
      </div>
      <div className="flex flex-col gap-0.5">
        {rows.map((row) => {
          const isActive =
            activeMailFolder !== null &&
            activeMailFolder.folderId === undefined &&
            activeMailFolder.role === row.role;
          return (
            <button
              key={row.role}
              type="button"
              onClick={() => onSelectFolder({ role: row.role, label: row.label })}
              className={`airdust-sidebar-item flex h-[28px] cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] tracking-[-0.01em] ${
                isActive
                  ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
                  : "font-medium text-[var(--sidebar-ink)]"
              }`}
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <MailboxIcon role={row.role} />
                <span className="truncate">{row.label}</span>
              </span>
              {row.count > 0 && (
                <span className="text-[11.5px] text-[var(--sidebar-muted)] tabular-nums">
                  {row.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <CustomFoldersDisclosure
        customFolders={customFolders}
        activeMailFolder={activeMailFolder}
        accountNameById={accountNameById}
        onSelectFolder={onSelectFolder}
      />
    </>
  );
}
