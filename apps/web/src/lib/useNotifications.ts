import { useCallback, useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NotificationsView } from "@airdust/contracts";

import { toastRpcError } from "./workspaceActionHelpers.ts";

function keepKnownAccess(
  next: NotificationsView,
  known: NotificationsView | null,
): NotificationsView {
  if (next.access !== "unavailable" || known === null) return next;
  return { ...next, access: known.access };
}

/**
 * Whether Airdust notifies. Asks again when the window comes back, as System Settings can change
 * it. When macOS does not answer then, what it said about Airdust before stays. An answer older
 * than the one shown or than a change is dropped, so it never undoes the switch. No answer counts
 * only when nothing newer is still being asked.
 */
export function useNotifications() {
  const [view, setView] = useState<NotificationsView | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const newestAskRef = useRef(0);
  const shownAskRef = useRef(0);
  const refresh = useCallback(() => {
    const ask = ++newestAskRef.current;
    void callDaemonRpc<NotificationsView>("notifications.get")
      .then((next) => {
        const isNewest = ask === newestAskRef.current;
        if (ask <= shownAskRef.current) return;
        if (next.access === "unavailable" && !isNewest) return;
        shownAskRef.current = ask;
        setHasFailed(false);
        setView((known) => keepKnownAccess(next, known));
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
        shownAskRef.current = newestAskRef.current;
        setView((known) => keepKnownAccess(next, known));
      })
      .catch((err: unknown) => toastRpcError(err, "Notifications could not be changed"))
      .finally(() => setIsChanging(false));
  };
  const isOn = view?.isOn === true && view.access !== "denied" && view.access !== "not_asked";
  return { view, hasFailed, refresh, isOn, isChanging, turn };
}
