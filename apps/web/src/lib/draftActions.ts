// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc, DAEMON_UNREACHABLE_MESSAGE } from "@airdust/client-runtime/daemonClient";
import type { WrittenText } from "@airdust/contracts";

import type { QueuedMail } from "./heldMailActions.ts";
import { moveInboxItem, undoInboxMove } from "./inboxMoves.ts";
import { showFailure, undoTime } from "./notices.ts";
import { keepReplyUndo } from "./replyUndo.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

export interface DraftPatch {
  readonly inboxId: string;
  readonly closingText?: string | undefined;
  readonly closingWritten?: WrittenText | null | undefined;
  readonly withSignature?: boolean | undefined;
  readonly toggleClaimId?: string | undefined;
  readonly removeToEmail?: string | undefined;
  readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
}

export interface ApproveDraftInput {
  readonly inboxId: string;
  readonly shownText: string;
  readonly withSignature?: boolean | undefined;
  readonly closingWritten?: WrittenText | undefined;
  readonly shouldOpen?: boolean | undefined;
}

interface ApproveDraftResult {
  readonly outboxId?: string;
  readonly state: string;
  readonly sendsAt?: number;
  readonly mailInboxId?: string;
}

interface DraftApprovalHelpers {
  readonly reloadMail: (inboxId: string) => Promise<void>;
  readonly cancelQueued: (mail: QueuedMail) => Promise<void>;
}

/** Says that a draft was approved, and when it goes out. */
function describeApproval(state: string, sendsAt: number | undefined): string {
  if (state !== "pending_undo") return "Draft approved, not sent";
  if (sendsAt === undefined) return "Draft approved, goes out when you’re online";
  const seconds = Math.max(1, Math.round((sendsAt - Date.now()) / 1000));
  return `Draft approved, sending in ${String(seconds)} ${seconds === 1 ? "second" : "seconds"}`;
}

async function showApprovedInConversation(
  ctx: WorkspaceActionContext,
  res: ApproveDraftResult & { readonly outboxId: string; readonly mailInboxId: string },
  helpers: DraftApprovalHelpers,
  shouldOpen: boolean,
): Promise<void> {
  const mail = { outboxId: res.outboxId, inboxId: res.mailInboxId, isInView: false };
  const text = describeApproval(res.state, res.sendsAt);
  if (shouldOpen) ctx.openMail(res.mailInboxId);
  if (res.state === "pending_undo") {
    keepReplyUndo(res.outboxId, {
      text,
      sendsAt: res.sendsAt,
      undo: () => void helpers.cancelQueued(mail),
    });
  } else {
    toast(text, {
      ...undoTime(res.sendsAt),
      action: { label: "Undo", onAction: () => void helpers.cancelQueued(mail) },
    });
  }
  await ctx.refreshSnapshot();
  if (shouldOpen) await helpers.reloadMail(res.mailInboxId);
}

async function finishStandaloneApproval(
  ctx: WorkspaceActionContext,
  inboxId: string,
  res: ApproveDraftResult,
): Promise<void> {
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
}

async function discardDraft(ctx: WorkspaceActionContext, inboxId: string): Promise<void> {
  const isDiscarded = await moveInboxItem(ctx, inboxId, { method: "inbox.delete" });
  if (!isDiscarded) return;
  toast("Draft discarded", {
    action: { label: "Undo", onAction: () => void undoInboxMove(ctx, { id: inboxId }) },
  });
}

/** Creates update, approval and discard actions for pending agent drafts. */
export function createDraftActions(ctx: WorkspaceActionContext, helpers: DraftApprovalHelpers) {
  return {
    discardDraft: (inboxId: string) => void discardDraft(ctx, inboxId),
    /**
     * Changes a draft. Returns whether it is as asked, which it also is when an address to add is
     * refused: there is nothing left to save then.
     */
    updateDraft: async (patch: DraftPatch): Promise<boolean> => {
      try {
        await callDaemonRpc("drafts.update", { ...patch });
        return true;
      } catch (err) {
        showFailure(err, "The draft could not be changed");
        const isRefused = err instanceof Error && err.message !== DAEMON_UNREACHABLE_MESSAGE;
        return isRefused && patch.addToRecipient !== undefined;
      }
    },
    /** Approves a draft as it is shown. Returns whether it says something else by now. */
    approveDraft: async (input: ApproveDraftInput): Promise<boolean> => {
      const { inboxId, shownText, withSignature, closingWritten, shouldOpen = true } = input;
      const hasMovedOn = ctx.watchOpenings();
      try {
        const res = await callDaemonRpc<ApproveDraftResult | null>("drafts.stageApprove", {
          inboxId,
          shownText,
          withSignature,
          closingWritten,
        });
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
        if (res.mailInboxId !== undefined && res.outboxId !== undefined) {
          await showApprovedInConversation(
            ctx,
            { ...res, outboxId: res.outboxId, mailInboxId: res.mailInboxId },
            helpers,
            shouldOpen && !hasMovedOn(),
          );
          return false;
        }
        await finishStandaloneApproval(ctx, inboxId, res);
      } catch (err) {
        showFailure(err, "The draft was not approved");
      }
      return false;
    },
  };
}
