import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NotificationsView } from "@airdust/contracts";

import { toastRpcError } from "./workspaceActionHelpers.ts";

/**
 * Whether Airdust notifies. Asks again when the window comes back, as System Settings can change
 * it. When macOS does not answer then, what it said about Airdust before stays. An answer from
 * before a newer question or a change is dropped, so it never undoes the switch.
 */
export function useNotifications() {
  const [view, setView] = useState<NotificationsView | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const newestAskRef = useRef(0);
  const refresh = useCallback(() => {
    const ask = ++newestAskRef.current;
    void callDaemonRpc<NotificationsView>("notifications.get")
      .then((next) => {
        if (ask !== newestAskRef.current) return;
        setHasFailed(false);
        setView((known) =>
          next.access === "unavailable" && known !== null
            ? { ...next, access: known.access }
            : next,
        );
      })
      .catch(() => {
        if (ask === newestAskRef.current) setHasFailed(true);
      });
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  const turn = (isOn: boolean) => {
    setIsChanging(true);
    void callDaemonRpc<NotificationsView>("notifications.set", { isOn })
      .then((next) => {
        newestAskRef.current += 1;
        setView(next);
      })
      .catch((err: unknown) => toastRpcError(err, "Notifications could not be changed"))
      .finally(() => setIsChanging(false));
  };
  const isOn = view?.isOn === true && view.access !== "denied" && view.access !== "not_asked";
  return { view, hasFailed, refresh, isOn, isChanging, turn };
}
