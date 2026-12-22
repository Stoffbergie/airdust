// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc, subscribeDaemonEvents } from "@airdust/client-runtime/daemonClient";
import type { WorkspaceSnapshot } from "@airdust/contracts";

const DISCONNECT_NOTICE_DELAY_MS = 2000;

interface LoadedSnapshot {
  readonly snapshot: WorkspaceSnapshot | null;
  readonly loadCount: number;
}

/**
 * Runs one load at a time. `reload` guarantees a load that starts after the call; `settle` waits
 * for the load a change event already started and only starts one when nothing is running.
 */
function createCoalescedLoader(load: () => Promise<void>) {
  let running: Promise<void> | null = null;
  let followUp: Promise<void> | null = null;
  const start = () => {
    running = load().finally(() => {
      running = null;
    });
    return running;
  };
  return {
    reload: () => {
      if (running === null) return start();
      followUp ??= running.then(() => {
        followUp = null;
        return running ?? start();
      });
      return followUp;
    },
    settle: () => followUp ?? running ?? start(),
  };
}

function useSnapshotLoader() {
  const [loaded, setLoaded] = useState<LoadedSnapshot>({ snapshot: null, loadCount: 0 });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loader] = useState(() =>
    createCoalescedLoader(async () => {
      try {
        const snapshot = await callDaemonRpc<WorkspaceSnapshot>("workspace.snapshot");
        setLoaded((prev) => ({ snapshot, loadCount: prev.loadCount + 1 }));
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Unable to load your workspace");
      }
    }),
  );
  return { ...loaded, loadError, loader };
}

/** Holds the latest workspace snapshot, reloading whenever the daemon connects or changes. */
export function useDaemonSnapshot() {
  const { snapshot, loadCount, loadError, loader } = useSnapshotLoader();
  const [connected, setConnected] = useState(true);
  const [connectionLost, setConnectionLost] = useState(false);

  useEffect(
    () =>
      subscribeDaemonEvents({
        onRevision: () => void loader.reload(),
        onConnectionChange: setConnected,
      }),
    [loader],
  );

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
    refreshSnapshot: loader.settle,
  };
}
