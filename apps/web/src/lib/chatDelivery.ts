import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import { restoreChatText } from "./savedDrafts.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

/** Names the text box a message was written in. */
export function chatDraftKey(channelId: string, parentId?: string): string {
  return parentId === undefined ? `chat:${channelId}` : `chat:${channelId}:${parentId}`;
}

/** Takes back an undelivered message and puts its text back where it was written. */
export async function takeBackChatMessage(outboxId: string, draftKey: string): Promise<void> {
  try {
    const res = await callDaemonRpc<{
      readonly cancelled: boolean;
      readonly body?: string;
      readonly written?: WrittenText;
    }>("chat.cancelMessage", { outboxId });
    if (!res.cancelled) {
      toast("This message was already sent");
      return;
    }
    const { body, written } = res;
    if (body !== undefined) restoreChatText(draftKey, { text: body, written });
  } catch (err) {
    toastRpcError(err, "Could not take the message back");
  }
}

/** Says a message is on its way, while it can still be taken back. */
export function announceChatSend(outboxId: string, draftKey: string, label: string): void {
  toast(label, {
    action: { label: "Undo", onAction: () => void takeBackChatMessage(outboxId, draftKey) },
  });
}

/** Sends a message again that was held back or failed. */
export async function sendChatMessageAgain(outboxId: string, draftKey: string): Promise<void> {
  try {
    const res = await callDaemonRpc<{ readonly state: string }>("chat.sendAgain", { outboxId });
    if (res.state === "confirmed") toast("This message had already arrived");
    if (res.state === "pending_undo") announceChatSend(outboxId, draftKey, "Sending message…");
  } catch (err) {
    toastRpcError(err, "Could not send the message");
  }
}
