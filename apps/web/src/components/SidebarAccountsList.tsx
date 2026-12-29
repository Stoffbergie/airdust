import { ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";

import type {
  AccountSummary,
  MailFolderSelection,
  MailFolderSummary,
} from "../lib/workspaceTypes.ts";
import { SidebarAccountFolders } from "./SidebarAccountFolders.tsx";
import { AccountGlyph } from "./ui/source-icons.tsx";

/** The account whose mail is shown, and the mailbox of it when that is not the inbox. */
interface CurrentMailbox {
  readonly accountId: string;
  readonly folder: MailFolderSelection | null;
}

interface AccountRowProps {
  readonly account: AccountSummary;
  readonly name: string;
  readonly count: number;
}

function AccountCount({ count }: { readonly count: number }) {
  if (count === 0) return null;
  return (
    <span className="airdust-fold-in ml-auto shrink-0 text-[11.5px] font-normal text-[var(--sidebar-muted)] tabular-nums">
      {count}
    </span>
  );
}

function AccountRenameInput(
  props: AccountRowProps & {
    readonly onCommit: (nextLabel: string) => void;
    readonly onDone: (isByKeyboard: boolean) => void;
  },
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isByKeyboard = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(0, inputRef.current.value.length, "backward");
  }, []);

  return (
    <div className="flex h-[29px] items-center gap-2 rounded-[7px] bg-[var(--sidebar-hover)] px-2.5 text-[13px] font-medium tracking-[-0.01em] text-[var(--sidebar-ink-active)]">
      <AccountGlyph icon={props.account.icon} provider={props.account.mailProvider} />
      <input
        ref={inputRef}
        defaultValue={props.name}
        aria-label="Account name"
        spellCheck={false}
        autoComplete="off"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape") e.currentTarget.value = props.name;
          isByKeyboard.current = true;
          e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = e.currentTarget.value.trim();
          if (next !== "" && next !== props.name) props.onCommit(next);
          props.onDone(isByKeyboard.current);
        }}
        className="min-w-0 flex-1 bg-transparent outline-none select-text focus-visible:outline-none"
      />
      <AccountCount count={props.count} />
    </div>
  );
}

function SidebarAccountRow(
  props: AccountRowProps & {
    readonly foldersId: string;
    readonly isOpen: boolean;
    readonly isCurrent: boolean;
    readonly isMenuOpen: boolean;
    readonly isFocused: boolean;
    readonly onToggle: () => void;
    readonly onOpenMenu: (x: number, y: number) => void;
  },
) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { isFocused } = props;
  useEffect(() => {
    if (isFocused) buttonRef.current?.focus();
  }, [isFocused]);
  const isCurrentClosed = props.isCurrent && !props.isOpen;
  return (
    <button
      ref={buttonRef}
      type="button"
      data-fold={props.account.id}
      aria-expanded={props.isOpen}
      aria-controls={props.foldersId}
      onClick={props.onToggle}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onOpenMenu(e.clientX, e.clientY);
      }}
      title={props.account.address}
      className={`airdust-sidebar-item flex h-[29px] w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-left text-[13px] tracking-[-0.01em] ${
        isCurrentClosed
          ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
          : "font-medium text-[var(--sidebar-ink)]"
      } ${props.isMenuOpen ? "bg-[var(--sidebar-hover)]" : ""}`}
    >
      <AccountGlyph icon={props.account.icon} provider={props.account.mailProvider} />
      <span className="airdust-fold-in truncate">{props.name}</span>
      <ChevronRight
        size={12}
        strokeWidth={2.4}
        aria-hidden="true"
        className={`airdust-fold-in -ml-[3px] shrink-0 text-[var(--sidebar-muted)] transition-transform duration-200 ease-[cubic-bezier(.2,.8,.2,1)] ${props.isOpen ? "rotate-90" : ""}`}
      />
      <AccountCount count={props.count} />
    </button>
  );
}

/** The mail accounts in the sidebar. Each one opens to show its mailboxes. */
export function SidebarAccountsList(props: {
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly mailFolders: ReadonlyArray<MailFolderSummary>;
  readonly mailByAccount: Readonly<Record<string, number>>;
  readonly current: CurrentMailbox | null;
  readonly openIds: ReadonlySet<string>;
  readonly menuAccountId: string | null;
  readonly renamingId: string | null;
  readonly renamedId: string | null;
  readonly onToggleAccount: (accountId: string) => void;
  readonly onFinishRename: (accountId: string, isByKeyboard: boolean) => void;
  readonly onRenameAccount: (accountId: string, label: string) => void;
  readonly onSelectAccountInbox: (accountId: string) => void;
  readonly onSelectMailFolder: (selection: MailFolderSelection) => void;
  readonly onOpenAccountMenu: (account: AccountSummary, x: number, y: number) => void;
}) {
  if (props.mailAccounts.length === 0) return null;
  return (
    <>
      <div className="airdust-fold-in mt-6 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)]">
        Accounts
      </div>
      <div className="flex flex-col gap-0.5">
        {props.mailAccounts.map((account) => {
          const { id } = account;
          const row = {
            account,
            name: account.label || account.address,
            count: props.mailByAccount[id] ?? 0,
          };
          const isOpen = props.openIds.has(id);
          const current = props.current?.accountId === id ? props.current : null;
          const foldersId = `account-folders-${id}`;
          return (
            <div key={id}>
              {props.renamingId === id ? (
                <AccountRenameInput
                  {...row}
                  onCommit={(label) => props.onRenameAccount(id, label)}
                  onDone={(isByKeyboard) => props.onFinishRename(id, isByKeyboard)}
                />
              ) : (
                <SidebarAccountRow
                  {...row}
                  foldersId={foldersId}
                  isOpen={isOpen}
                  isCurrent={current !== null}
                  isMenuOpen={props.menuAccountId === id}
                  isFocused={props.renamedId === id}
                  onToggle={() => props.onToggleAccount(id)}
                  onOpenMenu={(x, y) => props.onOpenAccountMenu(account, x, y)}
                />
              )}
              <SidebarAccountFolders
                id={foldersId}
                account={account}
                accountName={row.name}
                isOpen={isOpen}
                inboxCount={row.count}
                mailFolders={props.mailFolders}
                isCurrent={current !== null}
                currentFolder={current?.folder ?? null}
                onSelectInbox={props.onSelectAccountInbox}
                onSelectMailFolder={props.onSelectMailFolder}
              />
            </div>
          );
        })}
      </div>
    </>
  );
}
