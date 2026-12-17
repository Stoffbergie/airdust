import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  CalendarEventMutationInput,
  ConfiguredSourceId,
  RsvpHorizonView,
  RsvpStatus,
  SourceConfigMap,
} from "@airdust/contracts";

import { runConnectAgentAction, runPrivilegedAction } from "./privilegedActions.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";
import type { AttachedFileItem, NavSection } from "./workspaceTypes.ts";

export function toastRpcError(err: unknown, fallback: string): void {
  toast(err instanceof Error ? err.message : fallback);
}

export async function runRpcWithToast(
  ctx: WorkspaceActionContext,
  options: {
    readonly method: string;
    readonly params: Record<string, unknown>;
    readonly toastText?: string | undefined;
    readonly undo?:
      | { readonly inboxId: string; readonly outboxId?: string | undefined }
      | undefined;
  },
): Promise<boolean> {
  try {
    await callDaemonRpc(options.method, options.params);
    await ctx.refreshSnapshot();
    if (options.toastText === undefined) {
      return true;
    }
    const undo = options.undo;
    if (undo !== undefined) {
      toast(options.toastText, {
        action: {
          label: "Undo",
          onAction: () => {
            void undoInboxItem(ctx, undo.inboxId, undo.outboxId);
          },
        },
      });
    } else {
      toast(options.toastText);
    }
    return true;
  } catch (err) {
    toastRpcError(err, `Action ${options.method} failed`);
    return false;
  }
}

export async function undoInboxItem(
  ctx: WorkspaceActionContext,
  inboxId: string,
  outboxId?: string,
): Promise<void> {
  try {
    const res = await callDaemonRpc<{ readonly writebackCancelled?: boolean }>("inbox.undo", {
      id: inboxId,
      outboxId,
    });
    await ctx.refreshSnapshot();
    if (res.writebackCancelled === false) {
      toast("Restored in Airdust — already moved in Apple Mail");
    }
  } catch (err) {
    toastRpcError(err, "Undo failed");
  }
}

export function createChatActions(ctx: WorkspaceActionContext) {
  return {
    stageChatMessage: async (
      channelId: string,
      body: string,
      attachments?: ReadonlyArray<AttachedFileItem>,
      parentId?: string,
    ): Promise<boolean> => {
      try {
        await callDaemonRpc("chat.stageMessage", {
          channelId,
          parentId,
          body,
          attachmentNames: attachments?.map((a) => a.name),
        });
        await ctx.refreshSnapshot();
        await ctx.refreshActiveChat(channelId, parentId ?? ctx.activeThreadParentId);
        toast(parentId !== undefined ? "Thread reply staged locally" : "Message staged locally");
        return true;
      } catch (err) {
        toastRpcError(err, "Failed to stage chat message");
        return false;
      }
    },
    toggleChatReaction: (channelId: string, itemId: string, emoji: string) => {
      void (async () => {
        try {
          await callDaemonRpc("chat.toggleReaction", { itemId, emoji });
          await ctx.refreshActiveChat(channelId, ctx.activeThreadParentId);
        } catch (err) {
          toastRpcError(err, "Failed to update reaction");
        }
      })();
    },
  };
}

export function createCalendarActions(ctx: WorkspaceActionContext) {
  return {
    setInviteRsvp: (inviteId: string, status: RsvpStatus, proposedSlotLabel?: string) => {
      void (async () => {
        try {
          await runRpcWithToast(ctx, {
            method: "calendar.setRsvp",
            params: { inviteId, status, proposedSlotLabel },
            toastText:
              status === "proposed" && proposedSlotLabel !== undefined
                ? `Proposed ${proposedSlotLabel} (no-send)`
                : `RSVP "${status}" staged locally (no-send)`,
          });
          ctx.setRsvpHorizon(
            await callDaemonRpc<RsvpHorizonView | null>("calendar.getHorizon", { inviteId }),
          );
        } catch (err) {
          toastRpcError(err, "Failed to stage RSVP");
        }
      })();
    },
    saveCalendarEvent: (input: CalendarEventMutationInput) => {
      const updatedLabel = ctx.allowWriteback ? "Event updated" : "Event updated locally";
      const createdLabel = ctx.allowWriteback ? "Event created" : "Event created locally";
      void runRpcWithToast(ctx, {
        method: "calendar.upsertEvent",
        params: { ...input },
        toastText: input.id !== undefined ? updatedLabel : createdLabel,
      });
    },
    deleteCalendarEvent: (eventId: string) => {
      void runRpcWithToast(ctx, {
        method: "calendar.deleteEvent",
        params: { eventId },
        toastText: ctx.allowWriteback ? "Event deleted" : "Event deleted locally",
      });
    },
  };
}

function createSystemAndAccountActions(ctx: WorkspaceActionContext) {
  return {
    saveSourceConfig: <K extends ConfiguredSourceId>(sourceId: K, patch: SourceConfigMap[K]) => {
      void runRpcWithToast(ctx, {
        method: "sources.saveConfig",
        params: { sourceId, patch },
        toastText: "Saved source settings",
      });
    },
    updateAccount: (input: {
      readonly accountId: string;
      readonly enabled?: boolean | undefined;
      readonly label?: string | undefined;
      readonly isPersonal?: boolean | undefined;
    }) => {
      const existing = ctx.accounts.find((acc) => acc.id === input.accountId);
      const unlockingPersonal = input.isPersonal === false && existing?.isPersonal === true;
      void runPrivilegedAction(ctx, {
        method: "accounts.update",
        params: { ...input },
        requiresConfirmation: unlockingPersonal,
      });
    },
    recheckPermissions: async (): Promise<void> => {
      try {
        await callDaemonRpc("system.recheckPermissions", {});
        await ctx.refreshSnapshot();
      } catch (err) {
        toastRpcError(err, "Failed to re-check permissions");
      }
    },
    completeOnboarding: () => {
      void runRpcWithToast(ctx, { method: "system.completeOnboarding", params: {} });
    },
    navigateTo: (targetSection: NavSection, targetId?: string, channelId?: string) => {
      ctx.setSection(targetSection);
      if (targetSection === "inbox") {
        ctx.setAccountFilter(null);
        if (targetId !== undefined) {
          ctx.setSelectedInboxId(targetId);
          ctx.setInspectedHistoryId(targetId);
        }
      } else if (targetSection === "calendar" && targetId !== undefined) {
        ctx.openCalendarEvent(targetId);
      }
      if (channelId !== undefined) ctx.setActiveChannelId(channelId);
    },
  };
}

export function createAgentAndSourceActions(ctx: WorkspaceActionContext) {
  return {
    toggleAgentScope: (agentId: string, scopeId: string) => {
      const agent = ctx.agents.find((a) => a.id === agentId);
      const scope = agent?.scopes.find((s) => s.id === scopeId);
      const widening = scope !== undefined && !scope.enabled;
      void runPrivilegedAction(ctx, {
        method: "agents.toggleScope",
        params: { agentId, scopeId },
        requiresConfirmation: widening,
        toastText: "Updated agent scope",
      });
    },
    setAgentRevoked: (agentId: string, revoked: boolean) => {
      void runPrivilegedAction(ctx, {
        method: "agents.setRevoked",
        params: { agentId, revoked },
        requiresConfirmation: !revoked,
        toastText: revoked ? "Revoked agent access" : "Restored agent access",
      });
    },
    approveAgentPending: (agentId: string): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "agents.approvePending",
        params: { agentId },
        requiresConfirmation: true,
        toastText: "Approved pending agent scope",
      }),
    connectAgent: (clientLabel: string, accountIds: ReadonlyArray<string>): Promise<boolean> =>
      runConnectAgentAction(ctx, clientLabel, accountIds),
    setSafetyMode: (patch: {
      readonly allowSend?: boolean | undefined;
      readonly allowWriteback?: boolean | undefined;
    }): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "system.setSafetyMode",
        params: { ...patch },
        requiresConfirmation: patch.allowSend === true || patch.allowWriteback === true,
        toastText: "Updated safety settings",
      }),
    ...createSystemAndAccountActions(ctx),
  };
}
