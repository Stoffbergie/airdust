import { DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useEffectEvent, useState } from "react";

import { isChatSource } from "@airdust/shared/chatSources";

import {
  buildFirstRunSyncState,
  type FirstRunReconnectTarget,
  type FirstRunSyncState,
  formatNeedsSignInSubtitle,
  formatProblemSubtitle,
} from "../../lib/firstRunSync.ts";
import { formatMonthLabel } from "../../lib/inboxItems.ts";
import type { useAirdustWorkspace } from "../../lib/useAirdustWorkspace.ts";
import { readSigningIn, useChatSignIns } from "../../lib/useChatSignIn.ts";
import { FirstRunBringingPanes } from "./FirstRunBringingPanes.tsx";
import { FirstRunButton } from "./FirstRunButton.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;
type BringingMode = "syncing" | "reconnect" | "problem" | "offline";

interface FirstRunBringingProps {
  readonly ws: Workspace;
  readonly onProgress: (percent: number) => void;
  readonly onDone: () => void;
}

function useSyncProgress(
  trueProgress: number,
  isSettled: boolean,
  isPaused: boolean,
  { onProgress, onDone }: Pick<FirstRunBringingProps, "onProgress" | "onDone">,
): number {
  const [shown, setShown] = useState(0);
  const finish = useEffectEvent(onDone);
  const advance = useEffectEvent((percent: number) => {
    setShown(percent);
    onProgress(percent);
  });

  useEffect(() => {
    if (isPaused) return;
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (shown < trueProgress) {
      const step = isReduced ? trueProgress : Math.min(trueProgress, shown + 30);
      const timer = window.setTimeout(() => advance(step), isReduced ? 120 : 280);
      return () => window.clearTimeout(timer);
    }
    if (!isSettled) return;
    const finishTimer = window.setTimeout(finish, isReduced ? 220 : 560);
    return () => window.clearTimeout(finishTimer);
  }, [isPaused, isSettled, shown, trueProgress]);

  return isPaused ? 100 : shown;
}

function describeProgress(progress: number): string {
  if (progress >= 100) return "Everything’s in place";
  if (progress < 60) return "Sorting your mail, chats and calendar";
  return "Checking every account";
}

function describeHeading(
  state: FirstRunSyncState,
  mode: BringingMode,
): { readonly title: string; readonly subtitle: string } {
  if (mode === "reconnect") {
    return { title: "Nearly there.", subtitle: formatNeedsSignInSubtitle(state.needsSignIn) };
  }
  if (mode === "offline") {
    return {
      title: "You’re offline.",
      subtitle:
        "Chats will finish syncing once you’re back online. Everything on this Mac is ready.",
    };
  }
  if (mode === "problem") {
    const base = formatProblemSubtitle(state.problems);
    const subtitle = state.isOfflineBlocked
      ? `${base} Chats will finish syncing once you’re back online.`
      : base;
    return { title: "Nearly there.", subtitle };
  }
  return {
    title: "Letting the dust settle.",
    subtitle: "Organising everything, so what needs you comes first.",
  };
}

function resolvePauseMode(state: FirstRunSyncState, isInitialPending: boolean): BringingMode {
  if (!isInitialPending && state.needsSignIn.length > 0) return "reconnect";
  if (!state.isReading && state.problems.length > 0) return "problem";
  if (!state.isReading && state.isOfflineBlocked) return "offline";
  return "syncing";
}

function BringingFooter(props: {
  readonly mode: BringingMode;
  readonly state: FirstRunSyncState;
  readonly progress: number;
  readonly onSignIn: (target: FirstRunReconnectTarget) => void;
  readonly onSkipReconnect: (key: string) => void;
  readonly onRetryOffline: () => void;
  readonly onRecheckProblems: () => void;
  readonly onDone: () => void;
}) {
  const { mode, state, progress } = props;
  const firstReconnect = state.needsSignIn[0];
  if (mode === "reconnect" && firstReconnect !== undefined) {
    return (
      <div
        className="first-run-foot-row first-run-enter"
        style={{ "--delay": "0.24s" } as CSSProperties}
      >
        <FirstRunButton isMain onClick={() => props.onSignIn(firstReconnect)}>
          {`Sign in to ${firstReconnect.label}`}
        </FirstRunButton>
        <FirstRunButton isQuiet onClick={() => props.onSkipReconnect(firstReconnect.key)}>
          Continue without it
        </FirstRunButton>
      </div>
    );
  }
  if (mode === "offline") {
    return (
      <div
        className="first-run-foot-row first-run-enter"
        style={{ "--delay": "0.24s" } as CSSProperties}
      >
        <FirstRunButton isMain onClick={props.onDone}>
          Continue to inbox
        </FirstRunButton>
        <FirstRunButton isQuiet onClick={props.onRetryOffline}>
          Try again
        </FirstRunButton>
      </div>
    );
  }
  if (mode === "problem") {
    return (
      <div
        className="first-run-foot-row first-run-enter"
        style={{ "--delay": "0.24s" } as CSSProperties}
      >
        <FirstRunButton isMain onClick={props.onDone}>
          Continue anyway
        </FirstRunButton>
        <FirstRunButton isQuiet onClick={props.onRecheckProblems}>
          Recheck
        </FirstRunButton>
      </div>
    );
  }
  return (
    <div className="first-run-load first-run-enter" style={{ "--delay": "0.24s" } as CSSProperties}>
      <div className="first-run-load-label">
        <span aria-live="polite">{describeProgress(progress)}</span>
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
  );
}

/** Steps 8 and 9: shows live syncing progress and handles any account that needs sign-in again. */
export function FirstRunBringing({ ws, onProgress, onDone }: FirstRunBringingProps) {
  const [skippedReconnectKeys, setSkippedReconnectKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const signIns = useChatSignIns(ws);
  const firstSyncPending = ws.snapshot?.firstSyncPending ?? false;
  const calendarFirstSyncPending = ws.snapshot?.calendarFirstSyncPending ?? false;
  const state = buildFirstRunSyncState({
    sources: ws.sources,
    accounts: ws.accounts,
    inboxItems: ws.inboxItems,
    syncedMailCount: ws.snapshot?.syncedMailCount,
    syncedCalendarEventCount: ws.snapshot?.syncedCalendarEventCount,
    channels: ws.channels,
    directMessages: ws.directMessages,
    notes: ws.notes,
    reminders: ws.reminders,
    firstSyncPending,
    calendarFirstSyncPending,
    isOffline: ws.snapshot?.network?.state === "offline",
    signingInSources: readSigningIn(signIns),
    skippedReconnectKeys,
  });
  const mode = resolvePauseMode(state, firstSyncPending || calendarFirstSyncPending);
  const isPaused = mode !== "syncing";
  const progress = useSyncProgress(state.progress, state.isSettled, isPaused, {
    onProgress,
    onDone,
  });
  const { title, subtitle } = describeHeading(state, mode);
  const calendarDay = String(ws.snapshot?.todayDayOfMonth ?? 15);
  const calendarMonth = formatMonthLabel(ws.nowMs);

  const handleSignIn = (target: FirstRunReconnectTarget) => {
    if (isChatSource(target.sourceId)) signIns[target.sourceId].signIn(target.accountId);
    else void ws.recheckPermissions();
  };

  const handleSkipReconnect = (key: string) => {
    setSkippedReconnectKeys((current) => new Set([...current, key]));
  };

  const handleRecheckProblems = () => {
    const hasChatProblem = state.problems.some((row) => isChatSource(row.id));
    if (hasChatProblem || state.isOfflineBlocked) void ws.checkNetwork();
    if (
      state.problems.some((row) => row.id === "calendar") &&
      ws.permissions.calendar !== "granted"
    ) {
      void ws.askForCalendarAccess();
      return;
    }
    void ws.recheckPermissions();
  };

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
      <FirstRunBringingPanes
        feed={state.feed}
        rows={state.rows}
        progress={isPaused ? 100 : progress}
        calendarDay={calendarDay}
        calendarMonth={calendarMonth}
      />
      <BringingFooter
        mode={mode}
        state={state}
        progress={progress}
        onSignIn={handleSignIn}
        onSkipReconnect={handleSkipReconnect}
        onRetryOffline={() => void ws.checkNetwork()}
        onRecheckProblems={handleRecheckProblems}
        onDone={onDone}
      />
    </div>
  );
}
