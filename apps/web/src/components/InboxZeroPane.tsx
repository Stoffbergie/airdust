import { ActionButton } from "./ui/action-button.tsx";

interface InboxZeroPaneProps {
  readonly accountFilter?: string | null | undefined;
  readonly totalIndexedItems: number;
  readonly hasAccounts?: boolean | undefined;
  readonly nextUpcomingEvent?: { readonly title: string; readonly timeLabel: string } | undefined;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onOpenSources?: (() => void) | undefined;
}

function ClearMark() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="mb-4 text-ink-muted opacity-70"
    >
      <circle cx="16" cy="16" r="11" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M11.5 16.5L14.5 19.5L20.5 13"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function resolveZeroCopy(
  unconfigured: boolean,
  accountFilter: string | null,
  nextUpcomingEvent: { readonly title: string; readonly timeLabel: string } | undefined,
): { readonly title: string; readonly subtitle: string } {
  if (unconfigured) {
    return {
      title: "Connect your sources.",
      subtitle: "Add local mail, chat, or calendar sources to populate your inbox.",
    };
  }
  if (accountFilter !== null) {
    return { title: "All caught up.", subtitle: `Nothing waiting in ${accountFilter}.` };
  }
  return {
    title: "Clear.",
    subtitle:
      nextUpcomingEvent !== undefined
        ? `Next up · ${nextUpcomingEvent.title} at ${nextUpcomingEvent.timeLabel}`
        : "Nothing waiting right now.",
  };
}

/** Inbox Zero calm state (`01c`) driven by live local index count and next calendar event. */
export function InboxZeroPane({
  accountFilter = null,
  totalIndexedItems,
  hasAccounts = true,
  nextUpcomingEvent,
  onClearFilter,
  onOpenSources,
}: InboxZeroPaneProps) {
  const unconfigured = !hasAccounts && totalIndexedItems === 0 && accountFilter === null;
  const copy = resolveZeroCopy(unconfigured, accountFilter, nextUpcomingEvent);

  return (
    <main className="airdust-sheet-canvas relative flex min-w-0 flex-col items-center justify-center overflow-hidden px-8 text-center">
      <div className="relative z-10 flex flex-col items-center">
        <ClearMark />
        <div className="font-display text-[40px] leading-[44px] font-bold tracking-[-0.025em] text-ink">
          {copy.title}
        </div>
        <p className="mt-2.5 max-w-[36ch] text-[13.5px] leading-5 text-ink-muted">
          {copy.subtitle}
        </p>
        {unconfigured && onOpenSources !== undefined && (
          <div className="mt-5">
            <ActionButton tone="primary" size="md" onClick={onOpenSources}>
              Set up sources
            </ActionButton>
          </div>
        )}
        {accountFilter !== null && onClearFilter !== undefined && (
          <div className="mt-5">
            <ActionButton tone="secondary" size="md" onClick={onClearFilter}>
              Show all accounts
            </ActionButton>
          </div>
        )}
      </div>
    </main>
  );
}
