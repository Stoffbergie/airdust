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
import type { NavSection } from "./workspaceTypes.ts";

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

let runningRecheck: Promise<void> | undefined;

/** Shares one recheck between everyone who asks, because it stays open while macOS asks for access. */
function recheckPermissions(ctx: WorkspaceActionContext): Promise<void> {
  runningRecheck ??= callDaemonRpc("system.recheckPermissions", {})
    .then(() => ctx.refreshSnapshot())
    .catch((err: unknown) => toastRpcError(err, "Failed to re-check permissions"))
    .finally(() => {
      runningRecheck = undefined;
    });
  return runningRecheck;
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

function toastCalendarWriteback(
  verb: string,
  writeback?: { readonly ok: boolean; readonly error?: string | undefined },
): void {
  if (writeback?.ok === true) {
    toast(`Event ${verb} in Apple Calendar`);
  } else if (writeback?.ok === false && writeback.error !== "local_only_event") {
    toast(`Event ${verb} locally (Apple Calendar: ${writeback.error ?? "failed"})`);
  } else {
    toast(`Event ${verb} locally`);
  }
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
    saveCalendarEvent: async (input: CalendarEventMutationInput): Promise<boolean> => {
      try {
        const res = await callDaemonRpc<{
          readonly writeback?: { readonly ok: boolean; readonly error?: string | undefined };
        }>("calendar.upsertEvent", { ...input });
        await ctx.refreshSnapshot();
        toastCalendarWriteback(input.id !== undefined ? "updated" : "created", res.writeback);
        return true;
      } catch (err) {
        toastRpcError(err, "Failed to save calendar event");
        return false;
      }
    },
    deleteCalendarEvent: (eventId: string) => {
      void (async () => {
        try {
          const res = await callDaemonRpc<{
            readonly writeback?: { readonly ok: boolean; readonly error?: string | undefined };
          }>("calendar.deleteEvent", { eventId });
          await ctx.refreshSnapshot();
          toastCalendarWriteback("deleted", res.writeback);
        } catch (err) {
          toastRpcError(err, "Failed to delete calendar event");
        }
      })();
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
      readonly icon?: string | undefined;
    }) => {
      void runPrivilegedAction(ctx, {
        method: "accounts.update",
        params: { ...input },
        requiresConfirmation: false,
      });
    },
    recheckPermissions: () => recheckPermissions(ctx),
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
    setAgentAccount: (agentId: string, accountId: string, enabled: boolean) => {
      void runPrivilegedAction(ctx, {
        method: "agents.setAccount",
        params: { agentId, accountId, enabled },
        requiresConfirmation: enabled,
      });
    },
    setAgentRevoked: (agentId: string, revoked: boolean): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "agents.setRevoked",
        params: { agentId, revoked },
        requiresConfirmation: !revoked,
        toastText: revoked ? "Revoked agent access" : "Restored agent access",
      }),
    removeAgent: (agentId: string): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "agents.remove",
        params: { agentId },
        requiresConfirmation: false,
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
