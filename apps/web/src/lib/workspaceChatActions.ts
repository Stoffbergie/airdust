import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import { announceChatSend, chatDraftKey, rememberChatDraftKey } from "./chatDelivery.ts";
import { WAITING_FOR_NETWORK } from "./heldMailActions.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

/** A message for a conversation or a thread. */
export interface StageChatMessageInput {
  /** Names the text, so that sending it again after a lost answer does not post it twice. */
  readonly sendId?: string | undefined;
  readonly channelId: string;
  readonly parentId?: string | undefined;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
}

async function runChatSessionUnlock(
  ctx: WorkspaceActionContext,
  method: "sources.unlockTeamsSession" | "sources.unlockSlackSession",
  label: string,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<{
      readonly ok: boolean;
      readonly isReading: boolean;
      readonly error?: string;
    }>(method, {});
    await ctx.refreshSnapshot();
    if (!res.ok) {
      toast(res.error ?? `Could not connect ${label}`);
      return false;
    }
    toast(
      res.isReading
        ? `Getting ${label} conversations…`
        : `${label} is connected, but its signed-in accounts are switched off`,
    );
    return true;
  } catch (err) {
    toastRpcError(err, `Could not connect ${label}`);
    return false;
  }
}

/** Chat message staging, reaction toggle, and explicit Teams/Slack session unlock actions. */
export function createChatActions(ctx: WorkspaceActionContext) {
  return {
    /** Sends a message. `draftKey` names the box it was written in, when that is not the chat's. */
    stageChatMessage: async (input: StageChatMessageInput, draftKey?: string): Promise<boolean> => {
      const { channelId, parentId } = input;
      const defaultKey = chatDraftKey(channelId, parentId);
      const boxKey = draftKey ?? defaultKey;
      try {
        const res = await callDaemonRpc<{
          readonly outboxId?: string;
          readonly state?: string;
        }>("chat.stageMessage", { ...input });
        if (res.outboxId !== undefined && res.state !== "confirmed" && boxKey !== defaultKey) {
          rememberChatDraftKey(res.outboxId, boxKey);
        }
        if (res.state === "pending_undo" && res.outboxId !== undefined) {
          const sending = parentId !== undefined ? "Sending thread reply…" : "Sending message…";
          const label = ctx.isOffline ? WAITING_FOR_NETWORK : sending;
          announceChatSend(res.outboxId, defaultKey, label, {
            useRememberedBox: boxKey !== defaultKey,
          });
        } else if (res.state === "staged_no_send") {
          toast("Sending is off, so this message was not sent");
        } else if (res.state === "uncertain") {
          toast("This message may not have arrived. Check it in the conversation");
        } else {
          toast("This message is already being sent or has been sent");
        }
        void ctx.refreshSnapshot();
        return true;
      } catch (err) {
        toastRpcError(err, "Could not send the message");
        return false;
      }
    },
    toggleChatReaction: (itemId: string, emoji: string) => {
      void (async () => {
        try {
          await callDaemonRpc("chat.toggleReaction", { itemId, emoji });
        } catch (err) {
          toastRpcError(err, "Failed to update reaction");
        }
      })();
    },
    unlockTeamsSession: () =>
      runChatSessionUnlock(ctx, "sources.unlockTeamsSession", "Microsoft Teams"),
    unlockSlackSession: () => runChatSessionUnlock(ctx, "sources.unlockSlackSession", "Slack"),
  };
}
