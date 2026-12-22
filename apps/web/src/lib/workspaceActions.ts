import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  AccountSummary,
  AgentConnectionView,
  MailThreadDetail,
  RsvpHorizonView,
} from "@airdust/contracts";

import {
  createAgentAndSourceActions,
  createCalendarActions,
  runRpcWithToast,
  toastRpcError,
  undoInboxItem,
} from "./workspaceActionHelpers.ts";
import { createChatActions } from "./workspaceChatActions.ts";
import type { NavSection } from "./workspaceTypes.ts";

/** Context needed to create daemon-backed workspace action dispatchers. */
export interface WorkspaceActionContext {
  readonly allowSend: boolean;
  readonly allowWriteback: boolean;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly agents: ReadonlyArray<AgentConnectionView>;
  readonly refreshSnapshot: () => Promise<void>;
  readonly refreshActiveChat: (channelId: string, parentId: string | null) => Promise<void>;
  readonly activeThreadParentId: string | null;
  readonly setMailDetail: (detail: MailThreadDetail | null) => void;
  readonly setRsvpHorizon: (horizon: RsvpHorizonView | null) => void;
  readonly setSelectedInboxId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  readonly getNextSelectionAfterRemove: (removedId: string) => string | null;
  readonly setInspectedHistoryId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  readonly setAccountFilter: (acc: string | null) => void;
  readonly setSection: (sec: NavSection) => void;
  readonly setSelectedAgentId: (id: string) => void;
  readonly openCalendarEvent: (eventId: string) => void;
  readonly setActiveChannelId: (id: string) => void;
  readonly setLastConnectedToken: (
    info: { readonly agentId: string; readonly token: string } | null,
  ) => void;
}

/** Input payload for staging a local no-send mail reply. */
export interface StageMailReplyInput {
  readonly inboxId: string;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly body: string;
  readonly recipients?: string | undefined;
}

/** Input payload for staging a brand-new composed email locally (no-send). */
export interface StageNewMailInput {
  readonly accountId?: string | undefined;
  readonly accountAddress: string;
  readonly to: string;
  readonly subject: string;
  readonly body: string;
  readonly attachmentNames?: ReadonlyArray<string> | undefined;
}

async function cancelStagedReply(
  ctx: WorkspaceActionContext,
  inboxId: string | undefined,
  outboxId: string,
): Promise<void> {
  try {
    const res = await callDaemonRpc<{ readonly cancelled?: boolean }>("outbox.cancel", {
      outboxId,
    });
    await ctx.refreshSnapshot();
    if (inboxId !== undefined) {
      ctx.setMailDetail(
        await callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId }),
      );
    }
    toast(res.cancelled === true ? "Cancelled queued send" : "Message is already sending or sent");
  } catch (err) {
    toastRpcError(err, "Failed to cancel staged message");
  }
}

async function runStageMailReply(
  ctx: WorkspaceActionContext,
  input: StageMailReplyInput,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<{ readonly outboxId: string; readonly state: string }>(
      "mail.stageReply",
      { ...input },
    );
    await ctx.refreshSnapshot();
    ctx.setMailDetail(
      await callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId: input.inboxId }),
    );
    toast(res.state === "pending_undo" ? "Reply queued to send" : "Reply staged locally", {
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
    const res = await callDaemonRpc<{ readonly outboxId: string; readonly state: string }>(
      "mail.stageNew",
      { ...input },
    );
    await ctx.refreshSnapshot();
    const hasAttachments = (input.attachmentNames?.length ?? 0) > 0;
    let label = "Email staged locally";
    if (res.state === "pending_undo") {
      label = "Email queued to send";
    } else if (hasAttachments && ctx.allowSend) {
      label = "Email staged locally (attachments are not sent yet)";
    }
    toast(label, {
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

function clearRemovedSelection(ctx: WorkspaceActionContext, removedId: string): void {
  const nextId = ctx.getNextSelectionAfterRemove(removedId);
  ctx.setInspectedHistoryId((prev) => (prev === removedId ? null : prev));
  ctx.setSelectedInboxId((prev) => (prev === removedId ? nextId : prev));
}

function createInboxAndMailActions(ctx: WorkspaceActionContext) {
  const runRemoval = (
    id: string,
    method: string,
    params: Record<string, unknown>,
    toastText: string,
  ) => {
    void runRpcWithToast(ctx, { method, params, toastText, undo: { inboxId: id } }).then((ok) => {
      if (ok) clearRemovedSelection(ctx, id);
    });
  };
  return {
    settleItem: (id: string) => runRemoval(id, "inbox.settle", { id }, "Settled locally"),
    archiveItem: (id: string) =>
      runRemoval(
        id,
        "inbox.archive",
        { id },
        ctx.allowWriteback ? "Archived (syncing to Mail)" : "Archived locally",
      ),
    deleteItem: (id: string) =>
      runRemoval(
        id,
        "inbox.delete",
        { id },
        ctx.allowWriteback ? "Deleted (syncing to Mail)" : "Removed from inbox",
      ),
    restoreToInbox: (id: string) => void undoInboxItem(ctx, id),
    toggleFlag: (id: string) => void runRpcWithToast(ctx, { method: "inbox.flag", params: { id } }),
    snoozeItem: (id: string, label: string, wakeAt?: number) =>
      runRemoval(id, "inbox.snooze", { id, label, wakeAt }, `Snoozed until ${label}`),
    stageMailReply: (input: StageMailReplyInput): Promise<boolean> => runStageMailReply(ctx, input),
    stageNewMail: (input: StageNewMailInput): Promise<boolean> => runStageNewMail(ctx, input),
    cancelOutboxItem: (outboxId: string, inboxId?: string): Promise<void> =>
      cancelStagedReply(ctx, inboxId, outboxId),
  };
}

function createDraftActions(ctx: WorkspaceActionContext) {
  return {
    updateDraft: (patch: {
      readonly inboxId: string;
      readonly closingText?: string | undefined;
      readonly toggleClaimId?: string | undefined;
      readonly removeToEmail?: string | undefined;
      readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
    }) => void runRpcWithToast(ctx, { method: "drafts.update", params: { ...patch } }),
    approveDraft: (inboxId: string) => {
      void (async () => {
        try {
          const res = await callDaemonRpc<{
            readonly outboxId: string;
            readonly state: string;
          } | null>("drafts.stageApprove", { inboxId });
          clearRemovedSelection(ctx, inboxId);
          await ctx.refreshSnapshot();
          const queued = res?.state === "pending_undo";
          toast(
            queued
              ? "Draft approved — sending in 5s"
              : "Draft approved & staged in outbox (no-send mode)",
            {
              action: {
                label: "Undo",
                onAction: () => {
                  void undoInboxItem(ctx, inboxId, res?.outboxId);
                },
              },
            },
          );
        } catch (err) {
          toastRpcError(err, "Failed to approve draft");
        }
      })();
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
    ...createAgentAndSourceActions(ctx),
  };
}
