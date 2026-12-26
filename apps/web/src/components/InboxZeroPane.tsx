import type { ReactNode } from "react";

import type { WorkspaceSnapshot } from "@airdust/contracts";

import { findMeetingPhase } from "../lib/meetingTimes.ts";
import { useClock } from "../lib/useClock.ts";
import type { AppIconTheme } from "../lib/workspaceTypes.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { AppIconTile } from "./ui/app-icon-tile.tsx";
import { JoinCallButton } from "./ui/join-call-button.tsx";

const MINUTE_MS = 60_000;

type NextEvent = NonNullable<WorkspaceSnapshot["nextUpcomingEvent"]>;

/** What the empty inbox shows besides what the list says. */
export interface InboxZeroFacts {
  readonly appIcon: AppIconTheme;
  readonly hasAccounts: boolean;
  readonly readingFirstTime: boolean;
  readonly nextUpcomingEvent: NextEvent | undefined;
  readonly onOpenSources: () => void;
}

interface InboxZeroPaneProps extends InboxZeroFacts {
  readonly accountFilter: string | null;
  readonly folderLabel: string | null;
  readonly fixedNowMs: number | undefined;
  readonly onClearFilter?: (() => void) | undefined;
}

function QuietPane({ children }: { readonly children: ReactNode }) {
  return (
    <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center px-8 text-center text-[13px] text-ink-muted">
      <p className="min-w-0 [overflow-wrap:anywhere]">{children}</p>
    </main>
  );
}

function CalmPane(props: {
  readonly appIcon: AppIconTheme;
  readonly title: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col items-center justify-center overflow-hidden px-8 text-center">
      <AppIconTile theme={props.appIcon} size="lg" />
      <h1 className="mt-3.5 font-display text-[36px] leading-10 font-bold tracking-[-0.025em] text-ink">
        {props.title}
      </h1>
      <p className="mt-2 line-clamp-2 w-full max-w-[52ch] text-[14px] leading-5 [overflow-wrap:anywhere] text-ink-muted">
        {props.children}
      </p>
      <div className="mt-5 empty:hidden">{props.action}</div>
    </main>
  );
}

/** Says how soon a call starts, or how long it runs, while that is a matter of minutes. */
function describeWait(startAt: number, nowMs: number): string | undefined {
  const minutes = Math.ceil((startAt - nowMs) / MINUTE_MS);
  if (minutes > 60) return undefined;
  if (minutes > 0) return `in ${String(minutes)} min`;
  return minutes === 0 ? "now" : `${String(-minutes)} min ago`;
}

/** The empty inbox with what comes next, and a way into its call. */
function ClearPane(props: {
  readonly appIcon: AppIconTheme;
  readonly event: NextEvent | undefined;
  readonly fixedNowMs: number | undefined;
}) {
  const { appIcon, event } = props;
  const { nowMs } = useClock(props.fixedNowMs);
  const phase = event && findMeetingPhase(event, nowMs);
  if (event === undefined || phase === "over") {
    return (
      <CalmPane appIcon={appIcon} title="Clear.">
        Nothing waiting right now
      </CalmPane>
    );
  }
  const { eventId, title, timeLabel, startAt, joinUrl } = event;
  const hasStarted = phase === "running";
  return (
    <CalmPane
      appIcon={appIcon}
      title="Clear."
      action={
        joinUrl !== undefined && (
          <JoinCallButton
            call={{ eventId, title, joinUrl }}
            note={describeWait(startAt, nowMs)}
            isDue={hasStarted}
          />
        )
      }
    >
      <span className="flex justify-center gap-[0.27em] whitespace-nowrap">
        {!hasStarted && <span>Next up is</span>}
        <span className="truncate" title={title}>
          {title}
        </span>
        <span>
          {hasStarted ? "started at" : "at"} {timeLabel}
        </span>
      </span>
    </CalmPane>
  );
}

/** The inbox with nothing in it: what comes next, or how to fill it. */
export function InboxZeroPane(props: InboxZeroPaneProps) {
  const { appIcon, accountFilter, folderLabel } = props;
  if (folderLabel !== null) return <QuietPane>Nothing in {folderLabel}</QuietPane>;
  if (accountFilter !== null) {
    return (
      <CalmPane
        appIcon={appIcon}
        title="All caught up."
        action={
          props.onClearFilter !== undefined && (
            <ActionButton tone="soft" size="md" onClick={props.onClearFilter}>
              Show all accounts
            </ActionButton>
          )
        }
      >
        Nothing waiting in {accountFilter}
      </CalmPane>
    );
  }
  if (props.readingFirstTime) {
    return <QuietPane>Reading your mail, notes and reminders for the first time…</QuietPane>;
  }
  if (!props.hasAccounts) {
    return (
      <CalmPane
        appIcon={appIcon}
        title="Connect your sources."
        action={
          <ActionButton tone="primary" size="md" onClick={props.onOpenSources}>
            Set up sources
          </ActionButton>
        }
      >
        Add mail, chat or a calendar to fill your inbox
      </CalmPane>
    );
  }
  return (
    <ClearPane appIcon={appIcon} event={props.nextUpcomingEvent} fixedNowMs={props.fixedNowMs} />
  );
}
