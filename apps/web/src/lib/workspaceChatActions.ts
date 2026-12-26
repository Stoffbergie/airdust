import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc, DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import {
  announceChatSend,
  chatDraftKey,
  markSharedChatSend,
  rememberChatDraftKey,
} from "./chatDelivery.ts";
import { WAITING_FOR_NETWORK } from "./heldMailActions.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

/** A message for a conversation or a thread. */
export interface StageChatMessageInput {
  /** Names the text, so that sending it again after a lost answer does not post it twice. */
  readonly sendId?: string | undefined;
  readonly channelId: string;
  readonly parentId?: string | undefined;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  /** True for text that was not written in the box of the chat, so that Undo leaves the box alone. */
  readonly isShared?: boolean | undefined;
  /** Called when the daemon definitively rejected the send (not a lost reply). */
  readonly onRefused?: (() => void) | undefined;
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

const STAGED_STATE_MESSAGES: Readonly<Record<string, string>> = {
  staged_no_send: "Sending is off, so this message was not sent",
  uncertain: "This message may not have arrived. Check it in the conversation",
};

function trackStagedBox(
  res: { readonly outboxId?: string; readonly state?: string },
  options: { readonly isShared: boolean; readonly defaultKey: string; readonly boxKey: string },
): void {
  if (res.outboxId === undefined) return;
  if (options.isShared) markSharedChatSend(res.outboxId);
  else if (res.state !== "confirmed" && options.boxKey !== options.defaultKey) {
    rememberChatDraftKey(res.outboxId, options.boxKey);
  }
}

function announceStagedChat(
  res: { readonly outboxId?: string; readonly state?: string },
  options: {
    readonly isShared: boolean;
    readonly defaultKey: string;
    readonly boxKey: string;
    readonly isThread: boolean;
    readonly isOffline: boolean;
  },
): void {
  const { isShared, defaultKey, boxKey, isThread, isOffline } = options;
  const { outboxId, state } = res;
  trackStagedBox(res, options);
  if (state === "pending_undo" && outboxId !== undefined) {
    const sending = isThread ? "Sending thread reply…" : "Sending message…";
    const label = isOffline ? WAITING_FOR_NETWORK : sending;
    announceChatSend(outboxId, isShared ? undefined : defaultKey, label, {
      useRememberedBox: !isShared && boxKey !== defaultKey,
    });
    return;
  }
  toast(
    STAGED_STATE_MESSAGES[state ?? ""] ?? "This message is already being sent or has been sent",
  );
}

/** Chat message staging, reaction toggle, and explicit Teams/Slack session unlock actions. */
export function createChatActions(ctx: WorkspaceActionContext) {
  return {
    /** Sends a message. `draftKey` names the box it was written in, when that is not the chat's. */
    stageChatMessage: async (input: StageChatMessageInput, draftKey?: string): Promise<boolean> => {
      const { isShared = false, onRefused, ...message } = input;
      const defaultKey = chatDraftKey(message.channelId, message.parentId);
      const boxKey = draftKey ?? defaultKey;
      try {
        const res = await callDaemonRpc<{
          readonly outboxId?: string;
          readonly state?: string;
        }>("chat.stageMessage", message);
        announceStagedChat(res, {
          isShared,
          defaultKey,
          boxKey,
          isThread: message.parentId !== undefined,
          isOffline: ctx.isOffline,
        });
        void ctx.refreshSnapshot();
        return true;
      } catch (err) {
        if (err instanceof Error && err.message !== DAEMON_UNREACHABLE_MESSAGE) onRefused?.();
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
