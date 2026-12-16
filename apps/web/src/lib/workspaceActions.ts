import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MailThreadDetail, RsvpHorizonView } from "@airdust/contracts";

import {
  createAgentAndSourceActions,
  createCalendarActions,
  createChatActions,
  runRpcWithToast,
  toastRpcError,
  undoInboxItem,
} from "./workspaceActionHelpers.ts";
import type { NavSection } from "./workspaceTypes.ts";

/** Context needed to create daemon-backed workspace action dispatchers. */
export interface WorkspaceActionContext {
  readonly refreshSnapshot: () => Promise<void>;
  readonly refreshActiveChat: (channelId: string, parentId: string | null) => Promise<void>;
  readonly activeThreadParentId: string | null;
  readonly setMailDetail: (detail: MailThreadDetail | null) => void;
  readonly setRsvpHorizon: (horizon: RsvpHorizonView | null) => void;
  readonly setSelectedInboxId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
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
  inboxId: string,
  outboxId: string,
): Promise<void> {
  try {
    await callDaemonRpc("outbox.cancel", { outboxId });
    await ctx.refreshSnapshot();
    ctx.setMailDetail(await callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId }));
  } catch (err) {
    toastRpcError(err, "Failed to cancel staged reply");
  }
}

async function runStageMailReply(
  ctx: WorkspaceActionContext,
  input: StageMailReplyInput,
): Promise<boolean> {
  try {
    const res = await callDaemonRpc<{ readonly outboxId: string }>("mail.stageReply", { ...input });
    await ctx.refreshSnapshot();
    ctx.setMailDetail(
      await callDaemonRpc<MailThreadDetail | null>("mail.getDetail", { inboxId: input.inboxId }),
    );
    toast("Reply staged locally", {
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

function createInboxAndMailActions(ctx: WorkspaceActionContext) {
  const clearRemovedSelection = (removedId: string) => {
    ctx.setInspectedHistoryId((prev) => (prev === removedId ? null : prev));
    ctx.setSelectedInboxId((prev) => (prev === removedId ? null : prev));
  };
  return {
    settleItem: (id: string) => {
      clearRemovedSelection(id);
      void runRpcWithToast(ctx, {
        method: "inbox.settle",
        params: { id },
        toastText: "Settled locally",
        undo: { inboxId: id },
      });
    },
    archiveItem: (id: string) => {
      clearRemovedSelection(id);
      void runRpcWithToast(ctx, {
        method: "inbox.archive",
        params: { id },
        toastText: "Archived locally",
        undo: { inboxId: id },
      });
    },
    deleteItem: (id: string) => {
      clearRemovedSelection(id);
      void runRpcWithToast(ctx, {
        method: "inbox.delete",
        params: { id },
        toastText: "Removed from inbox",
        undo: { inboxId: id },
      });
    },
    toggleFlag: (id: string) => void runRpcWithToast(ctx, { method: "inbox.flag", params: { id } }),
    snoozeItem: (id: string, label: string, wakeAt?: number) => {
      clearRemovedSelection(id);
      void runRpcWithToast(ctx, {
        method: "inbox.snooze",
        params: { id, label, wakeAt },
        toastText: `Snoozed until ${label}`,
        undo: { inboxId: id },
      });
    },
    stageMailReply: (input: StageMailReplyInput): Promise<boolean> => runStageMailReply(ctx, input),
    stageNewMail: (input: StageNewMailInput): Promise<boolean> =>
      runRpcWithToast(ctx, {
        method: "mail.stageNew",
        params: { ...input },
        toastText: "Email staged locally",
      }),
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
      ctx.setInspectedHistoryId((prev) => (prev === inboxId ? null : prev));
      ctx.setSelectedInboxId((prev) => (prev === inboxId ? null : prev));
      void (async () => {
        try {
          const res = await callDaemonRpc<{ readonly outboxId: string } | null>(
            "drafts.stageApprove",
            { inboxId },
          );
          await ctx.refreshSnapshot();
          toast("Draft approved & staged in outbox (no-send mode)", {
            action: {
              label: "Undo",
              onAction: () => {
                void undoInboxItem(ctx, inboxId, res?.outboxId);
              },
            },
          });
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
