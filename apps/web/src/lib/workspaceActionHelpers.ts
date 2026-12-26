import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  CalendarEventMutationInput,
  ConfiguredSourceId,
  RsvpHorizonView,
  RsvpStatus,
  SafetySwitches,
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
  },
): Promise<boolean> {
  try {
    await callDaemonRpc(options.method, options.params);
    await ctx.refreshSnapshot();
    if (options.toastText !== undefined) toast(options.toastText);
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
    openEventInCalendar: async (eventId: string): Promise<void> => {
      try {
        await callDaemonRpc("calendar.openEvent", { eventId });
      } catch (err) {
        toastRpcError(err, "Calendar did not open");
      }
    },
    saveCalendarEvent: (input: CalendarEventMutationInput): Promise<boolean> =>
      runRpcWithToast(ctx, {
        method: "calendar.upsertEvent",
        params: { ...input },
        toastText: input.id !== undefined ? "Event updated" : "Event created",
      }),
    deleteCalendarEvent: (eventId: string): Promise<boolean> =>
      runRpcWithToast(ctx, {
        method: "calendar.deleteEvent",
        params: { eventId },
        toastText: "Event deleted",
      }),
    discardKeptEdit: (eventId: string): Promise<boolean> =>
      runRpcWithToast(ctx, {
        method: "calendar.discardKeptEdit",
        params: { eventId },
        toastText: "Change discarded",
      }),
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
    navigateTo: (
      targetSection: NavSection,
      targetId?: string,
      channelId?: string,
      threadParentId?: string,
    ) => {
      ctx.setSection(targetSection);
      if (targetSection === "inbox") {
        ctx.setAccountFilter(null);
        if (targetId !== undefined) {
          ctx.setSelectedInboxId(targetId);
          ctx.setInspectedHistoryId(targetId);
          ctx.countPick();
        }
      } else if (targetSection === "calendar" && targetId !== undefined) {
        ctx.openCalendarEvent(targetId);
      }
      if (targetSection === "reminders" && targetId !== undefined) {
        ctx.openReminder(targetId);
      }
      if (channelId !== undefined) ctx.setActiveChannelId(channelId);
      if (targetSection === "chats" && targetId !== undefined) {
        ctx.focusChatMessage(targetId, threadParentId ?? null);
      }
    },
  };
}

export function createAgentAndSourceActions(ctx: WorkspaceActionContext) {
  return {
    setAgentAccounts: (agentId: string, accountIds: ReadonlyArray<string>, enabled: boolean) => {
      void runPrivilegedAction(ctx, {
        method: "agents.setAccounts",
        params: { agentId, accountIds, enabled },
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
    retryAgentKey: (): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "agents.retryKey",
        params: {},
        requiresConfirmation: false,
      }),
    startAgentsOver: (): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "agents.startOver",
        params: {},
        requiresConfirmation: true,
      }),
    connectAgent: (clientLabel: string, accountIds: ReadonlyArray<string>): Promise<boolean> =>
      runConnectAgentAction(ctx, clientLabel, accountIds),
    setSafetyMode: (patch: Partial<SafetySwitches>): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "system.setSafetyMode",
        params: { ...patch },
        requiresConfirmation: Object.values(patch).includes(true),
        toastText: "Updated safety settings",
      }),
    ...createSystemAndAccountActions(ctx),
  };
}
