// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NetworkView } from "@airdust/contracts";

import { endReplyUndo } from "./replyUndo.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

/** Formats a sync timestamp as `HH:MM` in 24-hour local time. */
export function formatSyncedTime(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  const date = new Date(ms);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

/** Discards an outbox item and shows an Undo toast that restores it. */
export async function discardOutboxWithUndo(outboxId: string): Promise<boolean> {
  try {
    await callDaemonRpc("outbox.discard", { outboxId });
    endReplyUndo(outboxId);
    toast("Discarded", {
      action: {
        label: "Undo",
        onAction: () => {
          void callDaemonRpc("outbox.restore", { outboxId }).catch((err: unknown) =>
            toastRpcError(err, "Could not bring this message back"),
          );
        },
      },
    });
    return true;
  } catch (err) {
    toastRpcError(err, "Could not discard this message");
    return false;
  }
}

/** Creates daemon-backed network connectivity actions for the sidebar sign and Settings. */
export function createNetworkActions(refreshSnapshot: () => Promise<void>) {
  return {
    checkNetwork: async (): Promise<NetworkView | undefined> => {
      try {
        const view = await callDaemonRpc<NetworkView>("network.check");
        await refreshSnapshot();
        return view;
      } catch (err) {
        toastRpcError(err, "Could not check the connection");
        return undefined;
      }
    },
    setStayOffline: async (isStayingOffline: boolean): Promise<NetworkView | undefined> => {
      try {
        const view = await callDaemonRpc<NetworkView>("network.stayOffline", { isStayingOffline });
        await refreshSnapshot();
        return view;
      } catch (err) {
        toastRpcError(err, "Could not change offline mode");
        return undefined;
      }
    },
  };
}
