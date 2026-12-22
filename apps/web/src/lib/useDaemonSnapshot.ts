// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import {
  callDaemonRpcAtRevision,
  subscribeDaemonEvents,
} from "@airdust/client-runtime/daemonClient";
import type { WorkspaceSnapshot } from "@airdust/contracts";

const DISCONNECT_NOTICE_DELAY_MS = 2000;
const LOAD_RETRY_DELAY_MS = 2000;
const CLOCK_RELOAD_MS = 60_000;
const NO_REVISION = -1;

interface LoadedSnapshot {
  readonly snapshot: WorkspaceSnapshot | null;
  readonly loadCount: number;
}

interface RevisionLoaderOptions {
  readonly load: () => Promise<{ readonly result: unknown; readonly revision: number }>;
  readonly onLoaded: (snapshot: WorkspaceSnapshot) => void;
  readonly onFailed: (error: unknown) => void;
}

/** Loads until the held data is at least as new as every revision the daemon has reported. */
function createRevisionLoader({ load, onLoaded, onFailed }: RevisionLoaderOptions) {
  let generation = 0;
  let heldRevision = NO_REVISION;
  let wantedRevision = NO_REVISION;
  let running: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let isRetry = false;

  const loadOnce = async (startedIn: number): Promise<boolean> => {
    const wantedAtStart = wantedRevision;
    try {
      const { result, revision } = await load();
      if (generation !== startedIn) return false;
      isRetry = false;
      heldRevision = revision;
      const daemonRestarted = revision < wantedAtStart;
      if (daemonRestarted) wantedRevision = revision;
      onLoaded(result as WorkspaceSnapshot);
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
    const isBehind = () => heldRevision < wantedRevision;
    let loaded = true;
    while (loaded && isBehind()) loaded = await loadOnce(startedIn);
    if (generation === startedIn) running = null;
  };
  const start = () => {
    if (running !== null || heldRevision >= wantedRevision) return;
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
  };
}

function useSnapshotLoader() {
  const [loaded, setLoaded] = useState<LoadedSnapshot>({ snapshot: null, loadCount: 0 });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loader] = useState(() =>
    createRevisionLoader({
      load: () => callDaemonRpcAtRevision("workspace.snapshot"),
      onLoaded: (snapshot) => {
        setLoaded((prev) => ({ snapshot, loadCount: prev.loadCount + 1 }));
        setLoadError(null);
      },
      onFailed: (err) => {
        setLoadError(err instanceof Error ? err.message : "Unable to load your workspace");
      },
    }),
  );
  return { ...loaded, loadError, loader };
}

/**
 * Holds the latest workspace snapshot, reloading whenever the daemon connects or changes, and once
 * a minute so that dates and times on screen keep up with the clock.
 */
export function useDaemonSnapshot() {
  const { snapshot, loadCount, loadError, loader } = useSnapshotLoader();
  const [connected, setConnected] = useState(true);
  const [connectionLost, setConnectionLost] = useState(false);

  useEffect(() => {
    let streamOpen = false;
    const unsubscribe = subscribeDaemonEvents({
      onRevision: loader.noteRevision,
      onConnectionChange: (isConnected) => {
        const streamLost = streamOpen && !isConnected;
        if (streamLost) loader.startOver();
        streamOpen = isConnected;
        setConnected(isConnected);
      },
    });
    loader.noteRevision(0);
    return () => {
      unsubscribe();
      loader.abandonLoads();
    };
  }, [loader]);

  useEffect(() => {
    const clock = setInterval(() => {
      if (document.visibilityState === "visible") loader.startOver();
    }, CLOCK_RELOAD_MS);
    return () => clearInterval(clock);
  }, [loader]);

  useEffect(() => {
    if (connected) return;
    const timer = setTimeout(() => setConnectionLost(true), DISCONNECT_NOTICE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setConnectionLost(false);
    };
  }, [connected]);

  return {
    snapshot,
    revision: loadCount,
    connectionLost,
    loadError,
    refreshSnapshot: loader.settled,
  };
}
