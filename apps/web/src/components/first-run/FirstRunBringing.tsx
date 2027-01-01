import { DialogTitle } from "@ui-sdk/react/dialog";
import { type CSSProperties, useEffect, useEffectEvent, useState } from "react";

import { isChatSource } from "@airdust/shared/chatSources";

import { advanceBar, EMPTY_BAR, placeBar } from "../../lib/firstRunBar.ts";
import { findFailure, findWait, type FirstRunWait } from "../../lib/firstRunSignIn.ts";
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

const TICK_MS = 100;
/** How long the full bar stands before the next step. */
const FULL_FOR_MS = 560;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

interface FirstRunBringingProps {
  readonly ws: Workspace;
  readonly onProgress: (percent: number) => void;
  readonly onDone: () => void;
}

/** Moves the bar tick by tick while something is read, and ends the step once it is full. */
function useSyncBar(
  reading: Pick<FirstRunSyncState, "share" | "isSettled">,
  isPaused: boolean,
  { onProgress, onDone }: Pick<FirstRunBringingProps, "onProgress" | "onDone">,
): number {
  const [bar, setBar] = useState(EMPTY_BAR);
  const percent = Math.round(bar.shown);
  const isFull = percent >= 100;
  const isOver = isFull && reading.isSettled;
  const finish = useEffectEvent(onDone);
  const advance = useEffectEvent(() => {
    const isStill = window.matchMedia(REDUCED_MOTION).matches;
    const next = isStill ? placeBar(bar, reading) : advanceBar(bar, reading);
    setBar(next);
    onProgress(Math.round(next.shown));
  });

  useEffect(() => {
    if (isPaused || isFull) return;
    const timer = window.setInterval(advance, TICK_MS);
    return () => window.clearInterval(timer);
  }, [isPaused, isFull]);
  useEffect(() => {
    if (isPaused || !isOver) return;
    const timer = window.setTimeout(finish, FULL_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [isPaused, isOver]);

  return isPaused ? 100 : percent;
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
  readonly wait: FirstRunWait | undefined;
  readonly onSignIn: (target: FirstRunReconnectTarget) => void;
  readonly onSkipReconnect: (key: string) => void;
  readonly onRetryOffline: () => void;
  readonly onRecheckProblems: () => void;
  readonly onDone: () => void;
}) {
  const { mode, state, progress } = props;
  const firstReconnect = state.needsSignIn[0];
  if (mode === "reconnect" && props.wait !== undefined) {
    return (
      <div
        className="first-run-foot-row first-run-enter"
        style={{ "--delay": "0s" } as CSSProperties}
      >
        <FirstRunButton isMain onClick={props.wait.onOpenApp}>
          {props.wait.openLabel}
        </FirstRunButton>
        <FirstRunButton isQuiet onClick={props.wait.onCancel}>
          Cancel
        </FirstRunButton>
      </div>
    );
  }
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
          Continue to Chats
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
    firstReads: ws.snapshot?.firstReads,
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
  const wait = findWait(signIns, ws.accounts);
  const isInitialPending = firstSyncPending || calendarFirstSyncPending;
  const mode = wait !== undefined ? "reconnect" : resolvePauseMode(state, isInitialPending);
  const isPaused = mode !== "syncing";
  const progress = useSyncBar(state, isPaused, { onProgress, onDone });
  const { title, subtitle } = describeHeading(state, mode);
  const signInNote = wait?.help ?? findFailure(signIns, state.needsSignIn[0]);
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
          aria-live="polite"
          className="first-run-subtitle first-run-enter"
          style={{ "--delay": "0.08s" } as CSSProperties}
        >
          {mode === "reconnect" ? (signInNote ?? subtitle) : subtitle}
        </p>
      </header>
      <FirstRunBringingPanes
        feed={state.feed}
        rows={state.rows}
        calendarDay={calendarDay}
        calendarMonth={calendarMonth}
      />
      <BringingFooter
        mode={mode}
        wait={wait}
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
