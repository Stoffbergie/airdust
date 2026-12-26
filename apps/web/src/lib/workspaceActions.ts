import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc, DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";
import type {
  AccountSummary,
  AgentConnectionView,
  AgentConnectResult,
  MailThreadDetail,
  RsvpHorizonView,
  WrittenText,
} from "@airdust/contracts";

import type { ForwardedOriginal } from "./composeHelpers.ts";
import { createForwardMailAction } from "./forwardMailAction.ts";
import {
  createHeldMailActions,
  describeHeldMail,
  putBackMail,
  WAITING_FOR_NETWORK,
} from "./heldMailActions.ts";
import {
  describeWakeTime,
  type InboxMove,
  moveInboxItem,
  restoreInboxItem,
  undoInboxMove,
} from "./inboxMoves.ts";
import type { CancelledMail, ReplyMode, SavedEmail } from "./savedDrafts.ts";
import { describeApproval, undoTime } from "./undoTime.ts";
import type { LeavingItem } from "./useInboxFeed.ts";
import {
  createAgentAndSourceActions,
  createCalendarActions,
  runRpcWithToast,
  toastRpcError,
} from "./workspaceActionHelpers.ts";
import { createChatActions } from "./workspaceChatActions.ts";
import type { AttachedFileItem, NavSection } from "./workspaceTypes.ts";

const NOT_SENT_LABEL = "Kept in Unsent, sending is off";

interface StagedMail {
  readonly outboxId: string;
  readonly state: string;
  readonly sendsAt?: number;
}

function describeStagedMail({ state, sendsAt }: StagedMail, queuedText: string): string {
  if (state === "pending_undo") return sendsAt === undefined ? WAITING_FOR_NETWORK : queuedText;
  if (state === "staged_no_send") return NOT_SENT_LABEL;
  return describeHeldMail(state) ?? "This is already being sent or has been sent";
}

/** Context needed to create daemon-backed workspace action dispatchers. */
export interface WorkspaceActionContext {
  readonly allowSend: boolean;
  readonly isOffline: boolean;
  /** Sample data stands still at this time. */
  readonly fixedNowMs: number | undefined;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly agents: ReadonlyArray<AgentConnectionView>;
  readonly refreshSnapshot: () => Promise<void>;
  readonly setMailDetail: (detail: MailThreadDetail | null) => void;
  readonly replaceRsvpHorizon: (inviteId: string, horizon: RsvpHorizonView | null) => void;
  readonly setSelectedInboxId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  readonly isListed: (id: string) => boolean;
  readonly leaveList: (id: string) => LeavingItem;
  readonly countPick: () => void;
  readonly watchOpenings: () => () => boolean;
  readonly setInspectedHistoryId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  readonly setAccountFilter: (acc: string | null) => void;
  readonly setSection: (sec: NavSection) => void;
  readonly setSelectedAgentId: (id: string) => void;
  readonly openCalendarEvent: (eventId: string) => void;
  readonly openReminder: (reminderId: string) => void;
  readonly setActiveChannelId: (id: string) => void;
  readonly focusChatMessage: (messageId: string, threadParentId: string | null) => void;
  readonly setLastConnectedToken: (info: AgentConnectResult | null) => void;
  readonly openCompose: (
    email: SavedEmail,
    options?: { readonly onlyIfNothingIsOpen: boolean },
  ) => void;
  readonly openMail: (inboxId: string) => void;
}

/** Input payload for staging a local no-send mail reply. */
export interface StageMailReplyInput {
  readonly sendId?: string | undefined;
  readonly inboxId: string;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  readonly to?: string | undefined;
  readonly cc?: string | undefined;
  readonly replyToItemId?: string | undefined;
  readonly replyMode?: ReplyMode | undefined;
  readonly withSignature?: boolean | undefined;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
}

/** Input payload for staging a brand-new composed email locally (no-send). */
export interface StageNewMailInput {
  readonly sendId: string;
  readonly accountId: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
  readonly written?: WrittenText | undefined;
  readonly attachments: ReadonlyArray<AttachedFileItem>;
  readonly original?: ForwardedOriginal | undefined;
  readonly withSignature?: boolean | undefined;
}

async function reloadMailDetail(ctx: WorkspaceActionContext, inboxId: string): Promise<void> {
  try {
    ctx.setMailDetail(await callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId }));
  } catch {
    ctx.setMailDetail(null);
  }
}

async function cancelStagedReply(
  ctx: WorkspaceActionContext,
  inboxId: string | undefined,
  outboxId: string,
): Promise<void> {
  try {
    const res = await callDaemonRpc<{
      readonly cancelled?: boolean;
      readonly isHeld?: boolean;
      readonly mail?: CancelledMail;
    }>("outbox.cancel", { outboxId });
    if (res.cancelled === true && res.isHeld !== true) {
      const email = await putBackMail(res.mail, inboxId, outboxId);
      if (email !== undefined) ctx.openCompose(email);
    }
    await ctx.refreshSnapshot();
    if (inboxId !== undefined) await reloadMailDetail(ctx, inboxId);
    if (res.isHeld === true) toast("Not sent again. It may have been sent before");
    else {
      toast(
        res.cancelled === true ? "Cancelled queued send" : "Message is already sending or sent",
      );
    }
  } catch (err) {
    toastRpcError(err, "Failed to cancel staged message");
  }
}

async function runStageMailReply(
  ctx: WorkspaceActionContext,
  input: StageMailReplyInput,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<StagedMail>("mail.stageReply", { ...input });
    void ctx.refreshSnapshot().then(() => reloadMailDetail(ctx, input.inboxId));
    toast(describeStagedMail(res, "Reply queued to send"), {
      ...undoTime(res.sendsAt),
      action: {
        label: "Cancel",
        onAction: () => {
          void cancelStagedReply(ctx, input.inboxId, res.outboxId);
        },
      },
    });
    return true;
  } catch (err) {
    toastRpcError(err, "Failed to stage mail reply");
    return false;
  }
}

async function runStageNewMail(
  ctx: WorkspaceActionContext,
  input: StageNewMailInput,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<StagedMail>("mail.stageNew", { ...input });
    void ctx.refreshSnapshot();
    toast(describeStagedMail(res, "Email queued to send"), {
      ...undoTime(res.sendsAt),
      action: {
        label: "Cancel",
        onAction: () => {
          void cancelStagedReply(ctx, undefined, res.outboxId);
        },
      },
    });
    return true;
  } catch (err) {
    toastRpcError(err, "Failed to stage email");
    return false;
  }
}

function createInboxAndMailActions(ctx: WorkspaceActionContext) {
  const runMove = (id: string, move: InboxMove) => void moveInboxItem(ctx, id, move);
  return {
    settleItem: (id: string) => runMove(id, { method: "inbox.settle", doneText: "Settled" }),
    archiveItem: (id: string) => runMove(id, { method: "inbox.archive", doneText: "Archived" }),
    deleteItem: (id: string) => runMove(id, { method: "inbox.delete", doneText: "Deleted" }),
    restoreToInbox: (id: string) =>
      void (ctx.isListed(id)
        ? restoreInboxItem(ctx, id)
        : runRpcWithToast(ctx, { method: "inbox.undo", params: { id } })),
    toggleFlag: (id: string) => void runRpcWithToast(ctx, { method: "inbox.flag", params: { id } }),
    snoozeItem: (id: string, label: string, wakeAt: number) =>
      runMove(id, {
        method: "inbox.snooze",
        doneText: `Snoozed until ${describeWakeTime(wakeAt, ctx.fixedNowMs)}`,
        params: { label, wakeAt },
      }),
    stageMailReply: (input: StageMailReplyInput): Promise<boolean> => runStageMailReply(ctx, input),
    stageNewMail: (input: StageNewMailInput): Promise<boolean> => runStageNewMail(ctx, input),
    cancelOutboxItem: (outboxId: string, inboxId?: string): Promise<void> =>
      cancelStagedReply(ctx, inboxId, outboxId),
  };
}

function createDraftActions(ctx: WorkspaceActionContext) {
  return {
    /**
     * Changes a draft. Returns whether it is as asked, which it also is when an address to add is
     * refused: there is nothing left to save then.
     */
    updateDraft: async (patch: {
      readonly inboxId: string;
      readonly closingText?: string | undefined;
      readonly toggleClaimId?: string | undefined;
      readonly removeToEmail?: string | undefined;
      readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
    }): Promise<boolean> => {
      try {
        await callDaemonRpc("drafts.update", patch);
        return true;
      } catch (err) {
        toastRpcError(err, "Failed to change the draft");
        const isRefused = err instanceof Error && err.message !== DAEMON_UNREACHABLE_MESSAGE;
        return isRefused && patch.addToRecipient !== undefined;
      }
    },
    /** Approves a draft as it is shown. Returns whether it says something else by now. */
    approveDraft: async (inboxId: string, shownText: string): Promise<boolean> => {
      try {
        const res = await callDaemonRpc<{
          readonly outboxId?: string;
          readonly state: string;
          readonly sendsAt?: number;
        } | null>("drafts.stageApprove", { inboxId, shownText });
        if (res === null) {
          toast("That draft is no longer waiting for approval");
          await ctx.refreshSnapshot();
          return false;
        }
        if (res.state === "changed") {
          toast("This draft was changed in another window. Read it again before you approve it");
          await ctx.refreshSnapshot();
          return true;
        }
        const leaving = ctx.leaveList(inboxId);
        toast(describeApproval(res.state, res.sendsAt), {
          ...undoTime(res.sendsAt),
          action: {
            label: "Undo",
            onAction: () => {
              void undoInboxMove(ctx, { id: inboxId, outboxId: res.outboxId });
            },
          },
        });
        await ctx.refreshSnapshot();
        leaving.finish();
      } catch (err) {
        toastRpcError(err, "Failed to approve draft");
      }
      return false;
    },
  };
}

/** Creates the full suite of daemon-backed workspace action callbacks. */
export function createWorkspaceActions(ctx: WorkspaceActionContext) {
  return {
    ...createInboxAndMailActions(ctx),
    ...createChatActions(ctx),
    ...createCalendarActions(ctx),
    ...createDraftActions(ctx),
    ...createForwardMailAction(ctx),
    ...createHeldMailActions(
      ctx,
      (inboxId) => reloadMailDetail(ctx, inboxId),
      (inboxId, outboxId) => cancelStagedReply(ctx, inboxId, outboxId),
    ),
    ...createAgentAndSourceActions(ctx),
  };
}
