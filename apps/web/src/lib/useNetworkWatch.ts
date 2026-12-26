import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

function checkNetwork(): void {
  void callDaemonRpc("network.check").catch(() => undefined);
}

/** Has the daemon look at the network the moment the window hears that it changed. */
export function useNetworkWatch(): void {
  useEffect(() => {
    window.addEventListener("online", checkNetwork);
    window.addEventListener("offline", checkNetwork);
    return () => {
      window.removeEventListener("online", checkNetwork);
      window.removeEventListener("offline", checkNetwork);
    };
  }, []);
}
