// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import {
  callDaemonRpcAtRevision,
  followDaemonRevisions,
  subscribeDaemonEvents,
} from "@airdust/client-runtime/daemonClient";
import type {
  SnapshotRowRun,
  WorkspaceSnapshot,
  WorkspaceSnapshotUpdate,
} from "@airdust/contracts";

import { pruneChatOutboxKeys } from "./chatDelivery.ts";
import { keepUnchanged } from "./keepUnchanged.ts";
import { setOfflineState } from "./networkContext.ts";
import { useReturnedNotes } from "./notes/returnedNotes.ts";
import { useAbandonedNotes } from "./notes/useAbandonedNotes.ts";
import { describeFailure, type FailureNotice, UNFORESEEN } from "./notices.ts";
import { pruneMailOutboxKeys, syncCompletedReminders } from "./reminderDraftKey.ts";
import { useDockBadge } from "./useDockBadge.ts";
import { useNetworkWatch } from "./useNetworkWatch.ts";
import { whileWindowIsUsed } from "./whileWindowIsUsed.ts";

const DISCONNECT_NOTICE_DELAY_MS = 2000;
const LOAD_RETRY_DELAY_MS = 2000;
const CLOCK_RELOAD_MS = 60_000;
const NO_REVISION = -1;

interface LoadedSnapshot {
  readonly snapshot: WorkspaceSnapshot | null;
  readonly loadCount: number;
}

/** A snapshot with the tags the daemon knows its parts by. */
interface HeldSnapshot {
  readonly snapshot: WorkspaceSnapshot;
  readonly tags: WorkspaceSnapshotUpdate["tags"];
}

interface RevisionLoaderOptions {
  readonly load: () => Promise<{ readonly held: HeldSnapshot; readonly revision: number }>;
  readonly onLoaded: (held: HeldSnapshot) => void;
  readonly onFailed: (error: unknown) => void;
}

function createWaitingList() {
  let waiting: Array<() => void> = [];
  return {
    wait: () => new Promise<void>((resolve) => waiting.push(resolve)),
    release: () => {
      for (const resolve of waiting) resolve();
      waiting = [];
    },
  };
}

/** Loads until the held data is at least as new as every revision the daemon has reported. */
function createRevisionLoader({ load, onLoaded, onFailed }: RevisionLoaderOptions) {
  let generation = 0;
  let heldRevision = NO_REVISION;
  let wantedRevision = NO_REVISION;
  let running: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let isRetry = false;
  const waitingForCurrent = createWaitingList();

  const isBehind = () => heldRevision < wantedRevision;
  const loadOnce = async (startedIn: number): Promise<boolean> => {
    const wantedAtStart = wantedRevision;
    try {
      const { held, revision } = await load();
      if (generation !== startedIn) return false;
      isRetry = false;
      heldRevision = revision;
      const daemonRestarted = revision < wantedAtStart;
      if (daemonRestarted) wantedRevision = revision;
      onLoaded(held);
      if (!isBehind()) waitingForCurrent.release();
      return true;
    } catch (err) {
      if (generation !== startedIn) return false;
      if (isRetry) onFailed(err);
      isRetry = true;
      retryTimer = setTimeout(start, LOAD_RETRY_DELAY_MS);
      return false;
    }
  };
  const catchUp = async (startedIn: number) => {
    let loaded = true;
    while (loaded && isBehind()) loaded = await loadOnce(startedIn);
    if (generation === startedIn) running = null;
  };
  const start = () => {
    if (running !== null || !isBehind()) return;
    clearTimeout(retryTimer);
    running = catchUp(generation);
  };
  const abandonLoads = () => {
    generation += 1;
    running = null;
    clearTimeout(retryTimer);
  };
  return {
    noteRevision: (revision: number) => {
      wantedRevision = Math.max(wantedRevision, revision);
      start();
    },
    startOver: () => {
      abandonLoads();
      heldRevision = NO_REVISION;
      wantedRevision = 0;
      start();
    },
    abandonLoads,
    settled: () => running ?? Promise.resolve(),
    /** Resolves once everything the daemon has reported is held, however often a load fails. */
    whenCurrent: () => (isBehind() ? waitingForCurrent.wait() : Promise.resolve()),
  };
}

/** Puts a list together from the rows that are held and the ones that came. */
function joinRowRuns(held: unknown, runs: ReadonlyArray<SnapshotRowRun>): ReadonlyArray<unknown> {
  const heldRows = held as ReadonlyArray<unknown>;
  return runs.flatMap((run) =>
    "rows" in run ? run.rows : heldRows.slice(run.heldFrom, run.heldTo),
  );
}

/** Asks only for the parts that differ from what is held, and fills in the rest from there. */
async function loadSnapshot(before: HeldSnapshot | null) {
  const { result, revision } = await callDaemonRpcAtRevision("workspace.snapshot", {
    heldTags: before?.tags ?? {},
    canTakeRows: true,
  });
  const { tags, changed, changedRows } = result as WorkspaceSnapshotUpdate;
  const heldParts = Object.entries(before?.snapshot ?? {})
    .filter(([name]) => name in tags && !(name in changed))
    .map(([name, part]) => {
      const runs = changedRows[name];
      return [name, runs === undefined ? part : joinRowRuns(part, runs)];
    });
  const complete = { ...Object.fromEntries(heldParts), ...changed } as WorkspaceSnapshot;
  return { held: { tags, snapshot: keepUnchanged(before?.snapshot, complete) }, revision };
}

function createSnapshotLoader(options: {
  readonly onLoaded: (snapshot: WorkspaceSnapshot) => void;
  readonly onFailed: (error: unknown) => void;
}) {
  let latest: HeldSnapshot | null = null;
  return createRevisionLoader({
    load: () => loadSnapshot(latest),
    onLoaded: (held) => {
      latest = held;
      options.onLoaded(held.snapshot);
    },
    onFailed: options.onFailed,
  });
}

function useSnapshotLoader() {
  const [loaded, setLoaded] = useState<LoadedSnapshot>({ snapshot: null, loadCount: 0 });
  const [loadError, setLoadError] = useState<FailureNotice | null>(null);
  const [loader] = useState(() =>
    createSnapshotLoader({
      onLoaded: (snapshot) => {
        setOfflineState(snapshot.network?.state === "offline");
        setLoaded((prev) => ({ snapshot, loadCount: prev.loadCount + 1 }));
        setLoadError(null);
      },
      onFailed: (err) => {
        setLoadError(
          describeFailure(err, UNFORESEEN, "Airdust could not load or refresh the workspace."),
        );
      },
    }),
  );
  return { ...loaded, loadError, loader };
}

function useConnectionLost(connected: boolean): boolean {
  const [connectionLost, setConnectionLost] = useState(false);
  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setConnectionLost(true), DISCONNECT_NOTICE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setConnectionLost(false);
    };
  }, [connected]);
  return connectionLost;
}

/**
 * Holds the latest workspace snapshot, reloading whenever the daemon connects or changes, and once
 * a minute so that dates and times on screen keep up with the clock. A hidden window lets go of the
 * daemon, which then has less to do, and reloads when it is back.
 */
export function useDaemonSnapshot() {
  const { snapshot, loadCount, loadError, loader } = useSnapshotLoader();
  useNetworkWatch();
  const [connected, setConnected] = useState(true);
  const connectionLost = useConnectionLost(connected);

  useEffect(() => {
    const unfollowRevisions = followDaemonRevisions(loader.noteRevision);
    const unsubscribe = whileWindowIsUsed(() => {
      let streamOpen = false;
      loader.startOver();
      return subscribeDaemonEvents((isConnected) => {
        const streamLost = streamOpen && !isConnected;
        if (streamLost) loader.startOver();
        streamOpen = isConnected;
        setConnected(isConnected);
      });
    });
    return () => {
      unsubscribe();
      unfollowRevisions();
      loader.abandonLoads();
    };
  }, [loader]);

  useEffect(() => {
    const clock = setInterval(() => {
      if (document.visibilityState === "visible") loader.startOver();
    }, CLOCK_RELOAD_MS);
    return () => clearInterval(clock);
  }, [loader]);

  useAbandonedNotes(connected && snapshot !== null);
  useReturnedNotes(snapshot?.notes);
  useDockBadge(snapshot);

  useEffect(() => {
    if (snapshot === null) return;
    syncCompletedReminders(snapshot.reminders);
    const liveOutboxIds = new Set([
      ...snapshot.outbox.map(({ id }) => id),
      ...(snapshot.unsentMail ?? []).map(({ id }) => id),
      ...(snapshot.outboxItems ?? []).map(({ id }) => id),
    ]);
    pruneMailOutboxKeys(liveOutboxIds);
    pruneChatOutboxKeys(liveOutboxIds);
  }, [snapshot]);

  return {
    snapshot,
    revision: loadCount,
    connectionLost,
    loadError,
    refreshSnapshot: loader.settled,
    reloadSnapshot: () => {
      loader.startOver();
      return loader.whenCurrent();
    },
    whenSnapshotCurrent: loader.whenCurrent,
  };
}
