import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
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
  /** True for text that was not written in the box of the chat, so that Undo leaves the box alone. */
  readonly isShared?: boolean | undefined;
  /** Keeps restored text separate from any unsent draft already in the chat box on Undo. */
  readonly keepSeparate?: boolean | undefined;
  /** Called when the daemon definitively rejected the send (not a lost reply). */
  readonly onRefused?: (() => void) | undefined;
}

interface UnlockSessionOptions {
  readonly accountId?: string | undefined;
  readonly onSignedIn?: ((ids: ReadonlyArray<string>) => void) | undefined;
}

interface ChatUnlock {
  readonly method:
    | "sources.unlockTeamsSession"
    | "sources.unlockSlackSession"
    | "sources.unlockWhatsappSession";
  readonly label: string;
  /** Said when the app has other accounts than the one asked for. */
  readonly elsewhere: string;
}

const TEAMS_UNLOCK: ChatUnlock = {
  method: "sources.unlockTeamsSession",
  label: "Microsoft Teams",
  elsewhere: "Sign in to that workspace in Microsoft Teams first",
};
const SLACK_UNLOCK: ChatUnlock = {
  method: "sources.unlockSlackSession",
  label: "Slack",
  elsewhere: "Sign in to that workspace in Slack first",
};
const WHATSAPP_UNLOCK: ChatUnlock = {
  method: "sources.unlockWhatsappSession",
  label: "WhatsApp",
  elsewhere: "WhatsApp is signed in with another number",
};

async function runChatSessionUnlock(
  ctx: WorkspaceActionContext,
  { method, label, elsewhere }: ChatUnlock,
  options?: UnlockSessionOptions,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<{
      readonly ok: boolean;
      readonly isReading: boolean;
      readonly signedInAccountIds?: ReadonlyArray<string> | undefined;
      readonly error?: string;
    }>(method, { accountId: options?.accountId });
    await ctx.refreshSnapshot();
    if (!res.ok) {
      toast(res.error ?? `Could not connect ${label}`);
      return false;
    }
    if (
      options?.accountId !== undefined &&
      res.signedInAccountIds !== undefined &&
      !res.signedInAccountIds.includes(options.accountId)
    ) {
      toast(elsewhere);
      return false;
    }
    if (res.signedInAccountIds !== undefined) {
      options?.onSignedIn?.(res.signedInAccountIds);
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
const DETACHED_SEND_ERRORS = new Set([
  "This was discarded in the outbox, so it is not sent. Send it again if you want it to go out",
  "An earlier version of this may have been sent already. This text is not sent yet",
]);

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
    readonly keepSeparate: boolean;
    readonly defaultKey: string;
    readonly boxKey: string;
    readonly isThread: boolean;
    readonly isOffline: boolean;
  },
): void {
  const { isShared, keepSeparate, defaultKey, boxKey, isThread, isOffline } = options;
  const { outboxId, state } = res;
  trackStagedBox(res, options);
  if (state === "pending_undo" && outboxId !== undefined) {
    const isWrittenInChat = !isShared && boxKey === defaultKey;
    if (isWrittenInChat) return;
    const sending = isThread ? "Sending thread reply…" : "Sending message…";
    const label = isOffline ? WAITING_FOR_NETWORK : sending;
    announceChatSend(outboxId, isShared ? undefined : defaultKey, label, {
      useRememberedBox: !isShared,
      keepSeparate,
    });
    return;
  }
  toast(
    STAGED_STATE_MESSAGES[state ?? ""] ?? "This message is already being sent or has been sent",
  );
}

/** Chat message staging, reaction toggle, and explicit session unlock actions. */
export function createChatActions(ctx: WorkspaceActionContext) {
  return {
    /** Sends a message. `draftKey` names the box it was written in, when that is not the chat's. */
    stageChatMessage: async (input: StageChatMessageInput, draftKey?: string): Promise<boolean> => {
      const { isShared = false, keepSeparate = false, onRefused, ...message } = input;
      const defaultKey = chatDraftKey(message.channelId, message.parentId);
      const boxKey = draftKey ?? defaultKey;
      try {
        const res = await callDaemonRpc<{
          readonly outboxId?: string;
          readonly state?: string;
        }>("chat.stageMessage", {
          ...message,
          ...(isShared && { isShared: true }),
          ...(keepSeparate && { keepSeparate: true }),
        });
        announceStagedChat(res, {
          isShared,
          keepSeparate,
          defaultKey,
          boxKey,
          isThread: message.parentId !== undefined,
          isOffline: ctx.isOffline,
        });
        void ctx.refreshSnapshot();
        return true;
      } catch (err) {
        if (err instanceof Error && DETACHED_SEND_ERRORS.has(err.message)) onRefused?.();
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
    unlockTeamsSession: (options?: UnlockSessionOptions) =>
      runChatSessionUnlock(ctx, TEAMS_UNLOCK, options),
    unlockSlackSession: (options?: UnlockSessionOptions) =>
      runChatSessionUnlock(ctx, SLACK_UNLOCK, options),
    unlockWhatsappSession: (options?: UnlockSessionOptions) =>
      runChatSessionUnlock(ctx, WHATSAPP_UNLOCK, options),
  };
}
