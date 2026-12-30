// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NetworkView } from "@airdust/contracts";

import { WAITS_AS_DRAFT } from "./heldMailActions.ts";
import { showFailure } from "./notices.ts";
import { nameOutboxItem } from "./outboxLabels.ts";
import { endReplyUndo } from "./replyUndo.ts";
import { readShownList, showRowNotice } from "./rowNotices.ts";

/** Formats a sync timestamp as `HH:MM` in 24-hour local time. */
export function formatSyncedTime(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  const date = new Date(ms);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

async function restoreOutboxItem(outboxId: string): Promise<boolean> {
  try {
    await callDaemonRpc("outbox.restore", { outboxId });
    return true;
  } catch (err) {
    showFailure(err, "Could not bring this message back");
    return false;
  }
}

/** Discards an outbox item, which can be undone. What came from a draft waits as that again. */
export async function discardOutboxWithUndo(
  item: { readonly id: string } & Parameters<typeof nameOutboxItem>[0],
): Promise<boolean> {
  const outboxId = item.id;
  const list = readShownList(outboxId);
  try {
    const { reopenedDraftInboxId } = await callDaemonRpc<{
      readonly reopenedDraftInboxId?: string;
    }>("outbox.discard", { outboxId });
    endReplyUndo(outboxId);
    if (reopenedDraftInboxId !== undefined) {
      toast(WAITS_AS_DRAFT);
      return true;
    }
    showRowNotice({
      item: list?.rows.find(({ id }) => id === outboxId) ?? item,
      name: nameOutboxItem(item),
      text: "Discarded",
      list,
      undo: () => restoreOutboxItem(outboxId),
    });
    return true;
  } catch (err) {
    showFailure(err, "Could not discard this message");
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
        showFailure(err, "Could not check the connection");
        return undefined;
      }
    },
    setStayOffline: async (isStayingOffline: boolean): Promise<NetworkView | undefined> => {
      try {
        const view = await callDaemonRpc<NetworkView>("network.stayOffline", { isStayingOffline });
        await refreshSnapshot();
        return view;
      } catch (err) {
        showFailure(err, "Could not change offline mode");
        return undefined;
      }
    },
  };
}
