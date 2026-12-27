import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { FocusedChatMessage } from "./workspaceTypes.ts";

interface ReachedMessage {
  readonly state: "found" | "gone" | "further-back";
  readonly threadParentId: string | null;
}

/** Goes to the message a quote repeats, which is downloaded first when it is not here yet. */
export async function openQuotedMessage(
  place: { readonly channelId: string; readonly messageId: string },
  showMessage: (message: FocusedChatMessage) => void,
): Promise<void> {
  try {
    const reached = await callDaemonRpc<ReachedMessage>("chat.reachMessage", place);
    if (reached.state === "found") {
      showMessage({ messageId: place.messageId, threadParentId: reached.threadParentId });
      return;
    }
    toast(
      reached.state === "gone"
        ? "This message is no longer available."
        : "This message is much further back. Click again to look further.",
    );
  } catch (err) {
    toastRpcError(err, "Could not reach this message");
  }
}
