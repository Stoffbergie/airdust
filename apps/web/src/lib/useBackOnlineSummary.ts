import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { BackOnlineView as BackOnlineData } from "@airdust/contracts";

import { toastRpcError } from "./workspaceActionHelpers.ts";

type SummaryState =
  | { readonly status: "loading"; readonly data: null }
  | { readonly status: "error"; readonly data: null }
  | { readonly status: "ready"; readonly data: BackOnlineData | null };

function fetchBackOnlineSummary(
  _revision: number,
  _backSince: number | undefined,
  _attempt: number,
): Promise<BackOnlineData | null> {
  return callDaemonRpc<BackOnlineData | null>("network.whatChanged");
}

/** Loads the Back online summary from the daemon with reload-on-revision and manual retry. */
export function useBackOnlineSummary(revision: number, backSince: number | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SummaryState>({ status: "loading", data: null });
  const [prevBackSince, setPrevBackSince] = useState(backSince);
  if (backSince !== prevBackSince) {
    setPrevBackSince(backSince);
    setState({ status: "loading", data: null });
  }

  useEffect(() => {
    let active = true;
    void fetchBackOnlineSummary(revision, backSince, attempt)
      .then((data) => {
        if (active) setState({ status: "ready", data });
      })
      .catch(() => {
        if (active) setState({ status: "error", data: null });
      });
    return () => {
      active = false;
    };
  }, [attempt, backSince, revision]);

  return {
    state,
    retry: () => {
      if (state.status === "loading") return;
      setState({ status: "loading", data: null });
      setAttempt((count) => count + 1);
    },
  };
}

/** Dismisses the Back online summary after forgetting the away window, surfacing RPC failures. */
export function useDismissBackOnline(options: {
  readonly isSyncing: boolean;
  readonly summary: BackOnlineData | null;
  readonly backSince: number | undefined;
  readonly onOpenInbox: () => void;
}) {
  const { isSyncing, summary, backSince, onOpenInbox } = options;
  const [dismissing, setDismissing] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dismissToInbox = async () => {
    if (dismissing) return;
    const untilMs = summary?.backAt ?? backSince;
    if (!isSyncing && untilMs !== undefined) {
      setDismissing(true);
      try {
        await callDaemonRpc("network.forgetTimeAway", { backAt: untilMs });
      } catch (err) {
        toastRpcError(err, "Could not dismiss Back online");
        if (mountedRef.current) setDismissing(false);
        return;
      }
      if (!mountedRef.current) return;
      setDismissing(false);
    }
    if (mountedRef.current) onOpenInbox();
  };

  return { dismissing, dismissToInbox };
}
