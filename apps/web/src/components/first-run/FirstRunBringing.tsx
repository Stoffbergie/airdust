import { DialogTitle } from "@ui-sdk/react/dialog";
import { AlertCircle, Check } from "lucide-react";
import { type CSSProperties, useEffect, useEffectEvent, useState } from "react";

import {
  buildFirstRunSyncState,
  type FirstRunFeedRow,
  type FirstRunSyncRow,
  formatNeedsSignInSubtitle,
} from "../../lib/firstRunSync.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { useChatSignIn } from "../../lib/useChatSignIn.ts";
import { AvatarBadge } from "../ui/avatar-badge.tsx";
import { SourceBrandIcon } from "../ui/source-brand-icon.tsx";
import { SkyButton } from "./SkyButton.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

interface FirstRunBringingProps {
  readonly ws: Workspace;
  readonly onDone: () => void;
}

function useSyncProgress(
  trueProgress: number,
  isSettled: boolean,
  hasReconnect: boolean,
  onDone: () => void,
): number {
  const [shown, setShown] = useState(() => Math.min(trueProgress, 64));
  const finish = useEffectEvent(onDone);

  useEffect(() => {
    if (hasReconnect) return;
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (shown < trueProgress) {
      const step = isReduced ? trueProgress : Math.min(trueProgress, shown + 18);
      const timer = window.setTimeout(() => setShown(step), isReduced ? 120 : 280);
      return () => window.clearTimeout(timer);
    }
    if (!isSettled) return;
    const finishTimer = window.setTimeout(finish, isReduced ? 220 : 560);
    return () => window.clearTimeout(finishTimer);
  }, [hasReconnect, isSettled, shown, trueProgress]);

  return hasReconnect ? 100 : shown;
}

function SyncFeedPane({ feed }: { readonly feed: ReadonlyArray<FirstRunFeedRow> }) {
  return (
    <div
      className="first-run-pane first-run-feed first-run-enter"
      style={{ "--delay": "0.08s" } as CSSProperties}
    >
      {feed.length === 0 ? (
        <div className="first-run-feed-empty">Waiting for your first messages to arrive…</div>
      ) : (
        feed.slice(0, 6).map((item) => (
          <div key={item.id} className="first-run-feed-row">
            <span className="first-run-feed-pic">
              <AvatarBadge
                kind={item.kind}
                initials={item.initials}
                tint={item.tint}
                avatarUrl={item.avatarUrl}
                senderEmail={item.senderEmail}
                calendarDay={item.calendarDay}
                size="lg"
              />
            </span>
            <span className="first-run-feed-text">
              <b>{item.title}</b>
              <small>{item.subtitle}</small>
            </span>
            <time>{item.time}</time>
          </div>
        ))
      )}
    </div>
  );
}

function SyncStatusRing({
  row,
  progress,
}: {
  readonly row: FirstRunSyncRow;
  readonly progress: number;
}) {
  if (row.status === "needs_sign_in") {
    return <AlertCircle size={26} className="first-run-warn" aria-hidden="true" />;
  }
  const isDone = row.status === "done" && progress >= 100;
  const pct = Math.min(92, Math.round(row.ratio * progress));
  const offset = isDone ? 0 : Math.round(72 - (72 * pct) / 100);
  return (
    <span
      className={`first-run-ring ${isDone ? "is-ok" : ""}`}
      style={{ "--offset": offset } as CSSProperties}
      aria-hidden="true"
    >
      <svg width="26" height="26" viewBox="0 0 26 26">
        <circle cx="13" cy="13" r="11.5" />
        <circle cx="13" cy="13" r="11.5" />
      </svg>
      <Check size={14} strokeWidth={3} />
    </span>
  );
}

function SyncSourcesPane(props: {
  readonly rows: ReadonlyArray<FirstRunSyncRow>;
  readonly progress: number;
}) {
  return (
    <div
      className="first-run-pane first-run-src first-run-enter"
      style={{ "--delay": "0.16s" } as CSSProperties}
    >
      {props.rows.map((row) => (
        <div
          key={row.id}
          className={`first-run-src-line ${row.status === "needs_sign_in" ? "is-bad" : ""}`}
        >
          <span className="first-run-src-icon">
            <SourceBrandIcon kind={row.id} size={40} />
          </span>
          <span className="first-run-src-meta">
            <b>{row.title}</b>
            <small>{row.countLabel}</small>
          </span>
          <SyncStatusRing row={row} progress={props.progress} />
        </div>
      ))}
    </div>
  );
}

function describeProgress(progress: number): string {
  if (progress >= 100) return "Everything’s in place";
  if (progress < 60) return "Sorting your mail, chats and calendar";
  return "Checking every account";
}

/** Steps 8 and 9: shows live syncing progress and handles any account that needs sign-in again. */
export function FirstRunBringing({ ws, onDone }: FirstRunBringingProps) {
  const teamsSignIn = useChatSignIn(ws, "teams");
  const slackSignIn = useChatSignIn(ws, "slack");
  const state = buildFirstRunSyncState({
    sources: ws.sources,
    accounts: ws.accounts,
    inboxItems: ws.inboxItems,
    channels: ws.channels,
    directMessages: ws.directMessages,
    notes: ws.notes,
    reminders: ws.reminders,
    firstSyncPending: ws.snapshot?.firstSyncPending ?? false,
  });
  const firstReconnect = state.needsSignIn[0];
  const hasReconnect = !(ws.snapshot?.firstSyncPending ?? false) && firstReconnect !== undefined;
  const progress = useSyncProgress(state.progress, state.isSettled, hasReconnect, onDone);

  const handleSignIn = () => {
    if (firstReconnect?.id === "teams") teamsSignIn.signIn();
    else if (firstReconnect?.id === "slack") slackSignIn.signIn();
    else void ws.recheckPermissions();
  };

  const title = hasReconnect ? "Nearly there." : "Letting the dust settle.";
  const subtitle = hasReconnect
    ? formatNeedsSignInSubtitle(state.needsSignIn)
    : "Organising everything, so what needs you comes first.";
  const progressLabel = describeProgress(progress);

  return (
    <div className="first-run-bringing">
      <header className="first-run-top is-tight">
        <DialogTitle className="first-run-title first-run-enter">{title}</DialogTitle>
        <p
          className="first-run-subtitle first-run-enter"
          style={{ "--delay": "0.08s" } as CSSProperties}
        >
          {subtitle}
        </p>
      </header>
      <SyncFeedPane feed={state.feed} />
      <SyncSourcesPane rows={state.rows} progress={hasReconnect ? 100 : progress} />
      {hasReconnect ? (
        <div
          className="first-run-foot-row first-run-enter"
          style={{ "--delay": "0.24s" } as CSSProperties}
        >
          <SkyButton isMain onClick={handleSignIn}>
            {`Sign in to ${firstReconnect.title}`}
          </SkyButton>
          <SkyButton isQuiet onClick={onDone}>
            Continue without it
          </SkyButton>
        </div>
      ) : (
        <div
          className="first-run-load first-run-enter"
          style={{ "--delay": "0.24s" } as CSSProperties}
        >
          <div className="first-run-load-label">
            <span aria-live="polite">{progressLabel}</span>
            <b>{`${String(progress)}%`}</b>
          </div>
          <div
            className="first-run-load-bar"
            role="progressbar"
            aria-label="Organising your accounts"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <i style={{ transform: `scaleX(${String(progress / 100)})` }} />
          </div>
        </div>
      )}
    </div>
  );
}
