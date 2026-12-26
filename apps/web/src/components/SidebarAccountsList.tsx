import { type MouseEvent, useEffect, useRef } from "react";

import type { AccountSummary, NavSection } from "../lib/workspaceTypes.ts";
import { AccountGlyph } from "./ui/source-icons.tsx";

const ACTIVE_CLICK_DELAY_MS = 200;

function AccountRenameInput(props: {
  readonly account: AccountSummary;
  readonly displayLabel: string;
  readonly count: number;
  readonly onCommit: (nextLabel: string) => void;
  readonly onDone: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <div className="airdust-sidebar-active flex h-[29px] items-center justify-between gap-2 rounded-[7px] px-2.5 text-[13px] font-medium text-[var(--sidebar-ink-active)]">
      <span className="inline-flex min-w-0 flex-1 items-center gap-2">
        <AccountGlyph icon={props.account.icon} />
        <input
          ref={inputRef}
          defaultValue={props.displayLabel}
          aria-label="Account name"
          spellCheck={false}
          autoComplete="off"
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") e.currentTarget.value = props.displayLabel;
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const trimmed = e.currentTarget.value.trim();
            if (trimmed.length > 0 && trimmed !== props.displayLabel) {
              props.onCommit(trimmed);
            }
            props.onDone();
          }}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--sidebar-ink-active)] outline-none select-text focus-visible:outline-none"
        />
      </span>
      {props.count > 0 && (
        <span className="shrink-0 text-[11.5px] text-[var(--sidebar-muted)] tabular-nums">
          {props.count}
        </span>
      )}
    </div>
  );
}

function SidebarAccountRow(props: {
  readonly account: AccountSummary;
  readonly isActive: boolean;
  readonly count: number;
  readonly renaming: boolean;
  readonly onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  readonly onDoubleClick: () => void;
  readonly onRename: (label: string) => void;
  readonly onFinishRename: () => void;
  readonly onContextMenu: (x: number, y: number) => void;
}) {
  const { account, isActive, count, renaming } = props;
  const displayLabel =
    account.label && account.label !== account.address ? account.label : account.address;
  if (renaming) {
    return (
      <AccountRenameInput
        account={account}
        displayLabel={displayLabel}
        count={count}
        onCommit={props.onRename}
        onDone={props.onFinishRename}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={props.onClick}
      onDoubleClick={(e) => {
        e.preventDefault();
        props.onDoubleClick();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onContextMenu(e.clientX, e.clientY);
      }}
      title={`${account.address} · Double-click to rename, right-click for mailboxes`}
      className={`airdust-sidebar-item flex h-[29px] cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 text-[13px] tracking-[-0.01em] ${
        isActive
          ? "airdust-sidebar-active font-semibold text-[var(--sidebar-ink-active)]"
          : "font-medium text-[var(--sidebar-ink)]"
      }`}
    >
      <span className="inline-flex min-w-0 items-center gap-2">
        <AccountGlyph icon={account.icon} />
        <span className="truncate">{displayLabel}</span>
      </span>
      {count > 0 && (
        <span className="shrink-0 text-[11.5px] text-[var(--sidebar-muted)] tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
}

/** Sidebar mail account list with double-click inline rename and right-click mailbox menu. */
export function SidebarAccountsList(props: {
  readonly activeSection: NavSection;
  readonly activeAccountFilter: string | null;
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly mailByAccount: Readonly<Record<string, number>>;
  readonly renamingId: string | null;
  readonly onSetRenamingId: (id: string | null) => void;
  readonly onSelectAccount: (accountId: string) => void;
  readonly onRenameAccount: (accountId: string, label: string) => void;
  readonly onOpenAccountMenu: (account: AccountSummary, x: number, y: number) => void;
}) {
  const pendingToggle = useRef<number | undefined>(undefined);
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  }, [props]);
  useEffect(() => () => window.clearTimeout(pendingToggle.current), []);

  if (props.mailAccounts.length === 0) return null;

  const handleAccountClick = (
    accountId: string,
    isActive: boolean,
    e: MouseEvent<HTMLButtonElement>,
  ) => {
    window.clearTimeout(pendingToggle.current);
    pendingToggle.current = undefined;
    if (!isActive || e.detail === 0) {
      props.onSelectAccount(accountId);
      return;
    }
    if (e.detail === 1) {
      pendingToggle.current = window.setTimeout(() => {
        pendingToggle.current = undefined;
        const { activeSection, activeAccountFilter, onSelectAccount } = latest.current;
        const isStillShown = activeSection === "inbox" && activeAccountFilter === accountId;
        if (isStillShown) onSelectAccount(accountId);
      }, ACTIVE_CLICK_DELAY_MS);
    }
  };

  const handleDoubleClick = (accountId: string) => {
    window.clearTimeout(pendingToggle.current);
    pendingToggle.current = undefined;
    props.onSetRenamingId(accountId);
  };

  return (
    <>
      <div className="mt-6 px-2.5 pb-1.5 text-[11.5px] font-medium text-[var(--sidebar-muted)]">
        Accounts
      </div>
      <div className="flex flex-col gap-0.5">
        {props.mailAccounts.map((acc) => {
          const isActive = props.activeSection === "inbox" && props.activeAccountFilter === acc.id;
          return (
            <SidebarAccountRow
              key={acc.id}
              account={acc}
              isActive={isActive}
              count={props.mailByAccount[acc.id] ?? 0}
              renaming={props.renamingId === acc.id}
              onClick={(e) => handleAccountClick(acc.id, isActive, e)}
              onDoubleClick={() => handleDoubleClick(acc.id)}
              onRename={(label) => props.onRenameAccount(acc.id, label)}
              onFinishRename={() => props.onSetRenamingId(null)}
              onContextMenu={(x, y) => props.onOpenAccountMenu(acc, x, y)}
            />
          );
        })}
      </div>
    </>
  );
}
