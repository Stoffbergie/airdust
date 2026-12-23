import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { announceChatSend, chatDraftKey } from "./chatDelivery.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

async function runChatSessionUnlock(
  ctx: WorkspaceActionContext,
  method: "sources.unlockTeamsSession" | "sources.unlockSlackSession",
  label: string,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<{
      readonly ok: boolean;
      readonly accountsFound?: number;
      readonly channelsSynced?: number;
      readonly error?: string;
    }>(method, {});
    await ctx.refreshSnapshot();
    if (!res.ok) {
      toast(res.error ?? `Failed to unlock ${label}`);
      return false;
    }
    const count = res.channelsSynced ?? 0;
    if (res.error !== undefined && res.error.length > 0) {
      toast(
        count > 0
          ? `Connected ${label} (${String(count)} channels synced; ${res.error})`
          : res.error,
      );
      return true;
    }
    toast(
      count > 0
        ? `Connected ${label} (${String(count)} channels synced)`
        : `Unlocked ${label} session`,
    );
    return true;
  } catch (err) {
    toastRpcError(err, `Failed to unlock ${label}`);
    return false;
  }
}

/** Chat message staging, reaction toggle, and explicit Teams/Slack session unlock actions. */
export function createChatActions(ctx: WorkspaceActionContext) {
  return {
    stageChatMessage: async (
      channelId: string,
      body: string,
      attachments?: ReadonlyArray<AttachedFileItem>,
      parentId?: string,
    ): Promise<boolean> => {
      try {
        const res = await callDaemonRpc<{
          readonly outboxId?: string;
          readonly state?: string;
        }>("chat.stageMessage", {
          channelId,
          parentId,
          body,
          attachmentNames: attachments?.map((a) => a.name),
        });
        if (res.state === "pending_undo" && res.outboxId !== undefined) {
          const label = parentId !== undefined ? "Sending thread reply…" : "Sending message…";
          announceChatSend(res.outboxId, chatDraftKey(channelId, parentId), label);
        } else {
          toast("Sending is off, so this message was not sent");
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
