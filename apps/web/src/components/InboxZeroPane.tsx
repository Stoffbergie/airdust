interface InboxZeroPaneProps {
  readonly onOpenSearch: () => void;
}

export function InboxZeroPane({ onOpenSearch }: InboxZeroPaneProps) {
  return (
    <main className="airdust-sheet-canvas relative flex min-w-0 flex-col items-center justify-center overflow-hidden rounded-[14px] px-8 text-center">
      <div className="airdust-sky-shaft pointer-events-none absolute inset-0" />
      <div className="relative z-10 flex flex-col items-center">
        <div className="font-display text-[44px] leading-none font-bold tracking-[-0.02em] text-ink">
          Clear.
        </div>
        <p className="mt-2.5 max-w-[34ch] text-[15px] leading-[23px] text-ink-secondary">
          All 14,280 existing messages stay searchable locally. New mail, chats, and invites land
          here as they arrive.
        </p>
        <button
          type="button"
          onClick={onOpenSearch}
          className="airdust-press mt-6 h-9 cursor-pointer rounded-[9px] border border-hairline-strong bg-[var(--sheet-canvas)] px-4 text-[13.5px] font-medium text-ink hover:bg-surface-hover"
        >
          Search with ⌘K
        </button>
      </div>
    </main>
  );
}
