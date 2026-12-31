import { callDaemonRpc, DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import {
  announceChatSend,
  chatDraftKey,
  markSharedChatSend,
  rememberChatDraftKey,
} from "./chatDelivery.ts";
import { toSentText } from "./draftText.ts";
import { endTold, tell } from "./headerNotices.ts";
import { WAITING_FOR_NETWORK } from "./heldMailActions.ts";
import {
  describeFailure,
  goesAtOnce,
  showFailure,
  showFailureNotice,
  UNFORESEEN,
} from "./notices.ts";
import type { SendReply } from "./sendReply.ts";
import { isChatStored } from "./storedTexts.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";
import type { AttachedFileItem } from "./workspaceTypes.ts";

/** A message for a conversation or a thread. */
export interface StageChatMessageInput {
  /** Names the text, so that sending it again after a lost answer does not post it twice. */
  readonly sendId?: string | undefined;
  readonly channelId: string;
  readonly parentId?: string | undefined;
  /** The message it answers with a quote. */
  readonly answersId?: string | undefined;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
  /** True for text that was not written in the box of the chat, so that Undo leaves the box alone. */
  readonly isShared?: boolean | undefined;
  /** Keeps restored text separate from any unsent draft already in the chat box on Undo. */
  readonly keepSeparate?: boolean | undefined;
  /** Called when the daemon definitively rejected the send (not a lost reply). */
  readonly onRefused?: (() => void) | undefined;
  /** Called with why it was not sent. Whoever takes this also shows it. */
  readonly onFailed?: ((reason: string) => void) | undefined;
  /** Called with its place in the outbox, when it can be taken back from there. */
  readonly onStaged?: ((outboxId: string) => void) | undefined;
}

/** Sends what was written for a conversation or a thread from there. */
export function sendTextTo(
  place: Pick<StageChatMessageInput, "channelId" | "parentId">,
  onSend: (input: StageChatMessageInput) => Promise<boolean>,
): SendReply {
  return (text, options) =>
    onSend({
      ...place,
      sendId: options?.sendId,
      answersId: options?.answersId,
      attachments: options?.attachments,
      keepSeparate: options?.keepSeparate,
      onFailed: options?.onFailed,
      onStaged: options?.onStaged,
      ...toSentText(text, "plain"),
    });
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
  const noticeId = `connect-${method}`;
  try {
    const res = await callDaemonRpc<{
      readonly ok: boolean;
      readonly isReading: boolean;
      readonly signedInAccountIds?: ReadonlyArray<string> | undefined;
      readonly error?: string;
    }>(method, { accountId: options?.accountId });
    await ctx.refreshSnapshot();
    if (!res.ok) {
      const text = `Could not connect ${label}`;
      showFailureNotice(
        res.error === undefined ? describeFailure(undefined, text) : { text: res.error },
        noticeId,
      );
      return false;
    }
    endTold(noticeId);
    if (
      options?.accountId !== undefined &&
      res.signedInAccountIds !== undefined &&
      !res.signedInAccountIds.includes(options.accountId)
    ) {
      tell(elsewhere);
      return false;
    }
    if (res.signedInAccountIds !== undefined) {
      options?.onSignedIn?.(res.signedInAccountIds);
    }
    tell(
      res.isReading
        ? `Getting ${label} conversations…`
        : `${label} is connected, but its signed-in accounts are switched off`,
    );
    return true;
  } catch (err) {
    showFailureNotice(describeFailure(err, `Could not connect ${label}`), noticeId);
    return false;
  }
}

const STAGED_STATE_MESSAGES: Readonly<Record<string, string>> = {
  staged_no_send: "Sending is off, so this message was not sent",
  uncertain: "This message may not have arrived. Check it in the conversation",
};
const NOT_SENT = "Could not send the message";
const DETACHED_SEND_ERRORS = new Set([
  "This was discarded in the outbox, so it is not sent. Send it again if you want it to go out",
  "An earlier version of this may have been sent already. This text is not sent yet",
]);

interface StagedChat {
  readonly outboxId?: string;
  readonly state?: string;
  readonly sendsAt?: number;
}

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
  res: StagedChat,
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
  const isWrittenInChat = !isShared && boxKey === defaultKey;
  if (isWrittenInChat) return;
  if (state === "pending_undo" && outboxId !== undefined) {
    const sending = isThread ? "Sending thread reply…" : "Sending message…";
    const label = isOffline ? WAITING_FOR_NETWORK : sending;
    announceChatSend(outboxId, isShared ? undefined : defaultKey, label, {
      useRememberedBox: !isShared,
      keepSeparate,
      isSentAtOnce: goesAtOnce(res.sendsAt),
    });
    return;
  }
  tell(STAGED_STATE_MESSAGES[state ?? ""] ?? "This message is already being sent or has been sent");
}

async function isStoredWithoutAnswer(
  err: unknown,
  message: StageChatMessageInput,
): Promise<boolean> {
  if (!(err instanceof Error) || err.message !== DAEMON_UNREACHABLE_MESSAGE) return false;
  return isChatStored(message).catch(() => false);
}

function tellNotSent(
  err: unknown,
  { onRefused, onFailed }: Pick<StageChatMessageInput, "onRefused" | "onFailed">,
): void {
  if (err instanceof Error && DETACHED_SEND_ERRORS.has(err.message)) onRefused?.();
  if (onFailed === undefined) showFailure(err, NOT_SENT);
  else onFailed(describeFailure(err, UNFORESEEN).text);
}

/** Chat message staging, reaction toggle, and explicit session unlock actions. */
export function createChatActions(ctx: WorkspaceActionContext) {
  return {
    /** Sends a message. `draftKey` names the box it was written in, when that is not the chat's. */
    stageChatMessage: async (input: StageChatMessageInput, draftKey?: string): Promise<boolean> => {
      const { isShared = false, keepSeparate = false, ...rest } = input;
      const { onRefused, onFailed, onStaged, ...message } = rest;
      const defaultKey = chatDraftKey(message.channelId, message.parentId);
      const boxKey = draftKey ?? defaultKey;
      try {
        const res = await callDaemonRpc<StagedChat>("chat.stageMessage", {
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
        const canTakeBack =
          res.state === "pending_undo" && !ctx.isOffline && !goesAtOnce(res.sendsAt);
        if (canTakeBack && res.outboxId !== undefined) onStaged?.(res.outboxId);
        void ctx.refreshSnapshot();
        return true;
      } catch (err) {
        if (await isStoredWithoutAnswer(err, message)) return true;
        tellNotSent(err, { onRefused, onFailed });
        return false;
      }
    },
    toggleChatReaction: (itemId: string, emoji: string) => {
      void (async () => {
        try {
          await callDaemonRpc("chat.toggleReaction", { itemId, emoji });
        } catch (err) {
          showFailure(err, "The reaction could not be changed");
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
