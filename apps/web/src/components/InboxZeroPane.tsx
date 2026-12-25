import { Check, Inbox } from "lucide-react";
import type { ReactNode } from "react";

import type { WorkspaceSnapshot } from "@airdust/contracts";

import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";
import { JoinCallButton } from "./ui/join-call-button.tsx";

export type NextUpcomingEvent = WorkspaceSnapshot["nextUpcomingEvent"];

interface InboxZeroPaneProps {
  readonly accountFilter?: string | null | undefined;
  readonly folderLabel: string | null;
  readonly totalIndexedItems: number;
  readonly hasAccounts?: boolean | undefined;
  readonly readingFirstTime: boolean;
  readonly nextUpcomingEvent?: NextUpcomingEvent;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onOpenSources?: (() => void) | undefined;
}

function describeNextEvent(event: NextUpcomingEvent): string {
  if (event === undefined) return "Nothing waiting right now.";
  return event.hasStarted
    ? `Started at ${event.timeLabel} · ${event.title}`
    : `Next up · ${event.title} at ${event.timeLabel}`;
}

function resolveZeroCopy(
  unconfigured: boolean,
  accountFilter: string | null,
  nextUpcomingEvent: NextUpcomingEvent,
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
  return { title: "Clear.", subtitle: describeNextEvent(nextUpcomingEvent) };
}

/** Inbox Zero calm state driven by live local index count and next calendar event. */
export function InboxZeroPane({
  accountFilter = null,
  folderLabel,
  totalIndexedItems,
  hasAccounts = true,
  readingFirstTime,
  nextUpcomingEvent,
  onClearFilter,
  onOpenSources,
}: InboxZeroPaneProps) {
  if (folderLabel !== null) {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center text-[13px] text-ink-muted">
        Nothing in {folderLabel}
      </main>
    );
  }
  const unconfigured = !hasAccounts && totalIndexedItems === 0 && accountFilter === null;
  if (readingFirstTime && accountFilter === null) {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center text-[13px] text-ink-muted">
        Reading your mail, notes and reminders for the first time…
      </main>
    );
  }
  const copy = resolveZeroCopy(unconfigured, accountFilter, nextUpcomingEvent);

  let actions: ReactNode;
  if (unconfigured && onOpenSources !== undefined) {
    actions = (
      <ActionButton tone="primary" size="md" onClick={onOpenSources}>
        Set up sources
      </ActionButton>
    );
  } else if (accountFilter !== null && onClearFilter !== undefined) {
    actions = (
      <ActionButton tone="secondary" size="md" onClick={onClearFilter}>
        Show all accounts
      </ActionButton>
    );
  } else if (nextUpcomingEvent?.joinUrl !== undefined) {
    actions = <JoinCallButton joinUrl={nextUpcomingEvent.joinUrl} />;
  }

  return (
    <main className="airdust-sheet-canvas relative flex min-w-0 flex-col items-center justify-center overflow-hidden">
      <EmptyState
        prominent
        icon={
          unconfigured ? (
            <Inbox size={20} strokeWidth={1.75} />
          ) : (
            <Check size={20} strokeWidth={2} />
          )
        }
        title={copy.title}
        description={copy.subtitle}
        actions={actions}
      />
    </main>
  );
}
