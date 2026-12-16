import { ActionButton } from "./ui/action-button.tsx";

interface InboxZeroPaneProps {
  readonly accountFilter?: string | null | undefined;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onOpenSearch: () => void;
}

export function InboxZeroPane({
  accountFilter = null,
  onClearFilter,
  onOpenSearch,
}: InboxZeroPaneProps) {
  return (
    <main className="airdust-sheet-canvas relative flex min-w-0 flex-col items-center justify-center overflow-hidden px-8 text-center">
      <div className="relative z-10 flex flex-col items-center">
        <div className="font-display text-[44px] leading-none font-bold tracking-[-0.025em] text-ink">
          {accountFilter !== null ? "All caught up." : "Clear."}
        </div>
        <p className="mt-2.5 max-w-[36ch] text-[15px] leading-[23px] text-ink-secondary">
          {accountFilter !== null
            ? `No waiting messages in ${accountFilter}. Other accounts still have active items.`
            : "All 14,280 existing messages stay searchable locally. New mail, chats, and invites land here as they arrive."}
        </p>
        <div className="mt-6 flex items-center gap-2.5">
          {accountFilter !== null && onClearFilter !== undefined && (
            <ActionButton tone="primary" size="md" onClick={onClearFilter}>
              Show all accounts
            </ActionButton>
          )}
          <ActionButton tone="secondary" size="md" onClick={onOpenSearch}>
            Search with ⌘K
          </ActionButton>
        </div>
      </div>
    </main>
  );
}
