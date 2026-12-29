import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  AgentChange,
  AgentIcon,
  AgentRights,
  CalendarEventMutationInput,
  ConfiguredSourceId,
  RsvpHorizonView,
  RsvpStatus,
  SafetySwitches,
  SourceConfigPatch,
} from "@airdust/contracts";

import type { AgentRequest } from "./agentSetup.ts";
import {
  runApproveRequestAction,
  runConnectAgentAction,
  runPrivilegedAction,
} from "./privilegedActions.ts";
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

/** Shares one recheck between everyone who asks, because it takes a moment. */
function recheckPermissions(ctx: WorkspaceActionContext): Promise<void> {
  runningRecheck ??= callDaemonRpc("system.recheckPermissions", {})
    .then(() => ctx.refreshSnapshot())
    .catch((err: unknown) => toastRpcError(err, "Failed to re-check permissions"))
    .finally(() => {
      runningRecheck = undefined;
    });
  return runningRecheck;
}

let runningCalendarAsk: Promise<boolean> | undefined;

/** Lets macOS ask for access to the calendar. Only for somebody who chose to allow it. */
function askForCalendarAccess(
  ctx: WorkspaceActionContext,
  options?: { readonly enableOnGrant?: boolean | undefined },
): Promise<boolean> {
  const payload = options?.enableOnGrant === true ? { enableOnGrant: true } : {};
  runningCalendarAsk ??= callDaemonRpc("calendar.askForAccess", payload)
    .then(async () => {
      await ctx.refreshSnapshot();
      return true;
    })
    .catch((err: unknown) => {
      toastRpcError(err, "macOS could not ask for your calendar");
      return false;
    })
    .finally(() => {
      runningCalendarAsk = undefined;
    });
  return runningCalendarAsk;
}

/** A question to the organiser of a meeting for another time, as the person wrote it. */
export interface MeetingQuestion {
  /** Stays the same when it is tried again, so that it goes out once. */
  readonly sendId: string;
  readonly inviteId: string;
  /** The way it goes out that the person was shown. */
  readonly routeId: string;
  /** The start and the organiser of the meeting that the person was shown. */
  readonly meetingStartAt: number;
  readonly organizerEmail: string | undefined;
  readonly startAt: number;
  readonly subject: string;
  readonly body: string;
  readonly withSignature?: boolean | undefined;
}

async function reloadHorizon(ctx: WorkspaceActionContext, inviteId: string): Promise<void> {
  const horizon = await callDaemonRpc<RsvpHorizonView | null>("calendar.getHorizon", { inviteId });
  ctx.replaceRsvpHorizon(inviteId, horizon);
}

async function changeAsk(
  ctx: WorkspaceActionContext,
  inviteId: string,
  change: () => Promise<unknown>,
): Promise<boolean> {
  let wasTaken = true;
  try {
    await change();
  } catch (err) {
    wasTaken = false;
    toastRpcError(err, "That did not work. Try again");
  }
  await reloadHorizon(ctx, inviteId).catch(() => {
    void 0;
  });
  return wasTaken;
}

export function createCalendarActions(ctx: WorkspaceActionContext) {
  return {
    setInviteRsvp: (inviteId: string, status: RsvpStatus) => {
      void (async () => {
        try {
          await runRpcWithToast(ctx, {
            method: "calendar.setRsvp",
            params: { inviteId, status },
            toastText: `RSVP "${status}" staged locally (no-send)`,
          });
          await reloadHorizon(ctx, inviteId);
        } catch (err) {
          toastRpcError(err, "Failed to stage RSVP");
        }
      })();
    },
    askOrganizer: (question: MeetingQuestion): Promise<boolean> =>
      changeAsk(ctx, question.inviteId, () =>
        callDaemonRpc("calendar.askOrganizer", { ...question }),
      ),
    takeBackAsk: async (inviteId: string, outboxId: string): Promise<void> => {
      await changeAsk(ctx, inviteId, async () => {
        const { cancelled } = await callDaemonRpc<{ readonly cancelled: boolean }>(
          "calendar.takeBackAsk",
          { outboxId },
        );
        if (!cancelled) throw new Error("This question can no longer be undone");
      });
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

function createAppleMailActions(ctx: WorkspaceActionContext) {
  return {
    showAppleMail: (isShown: boolean): Promise<boolean> =>
      runRpcWithToast(ctx, { method: "mail.setAppShown", params: { isShown } }),
    restartAppleMail: (): Promise<boolean> =>
      runRpcWithToast(ctx, {
        method: "mail.restartApp",
        params: {},
        toastText: "Apple Mail restarted",
      }),
  };
}

/** Opens one thing in a part of Airdust that only needs its id. */
function openTarget(ctx: WorkspaceActionContext, section: NavSection, targetId: string): void {
  if (section === "calendar") ctx.openCalendarEvent(targetId);
  if (section === "reminders") ctx.openReminder(targetId);
  if (section === "agents") ctx.setSelectedAgentId(targetId);
}

function createSystemAndAccountActions(ctx: WorkspaceActionContext) {
  return {
    saveSourceConfig: <K extends ConfiguredSourceId>(
      sourceId: K,
      patch: SourceConfigPatch<K>,
    ): Promise<boolean> =>
      runRpcWithToast(ctx, {
        method: "sources.saveConfig",
        params: { sourceId, patch },
      }),
    updateAccount: (input: {
      readonly accountId: string;
      readonly enabled?: boolean | undefined;
      readonly label?: string | undefined;
      readonly icon?: string | undefined;
    }) =>
      runPrivilegedAction(ctx, {
        method: "accounts.update",
        params: { ...input },
        requiresConfirmation: false,
      }),
    ...createAppleMailActions(ctx),
    recheckPermissions: () => recheckPermissions(ctx),
    askForCalendarAccess: (options?: { readonly enableOnGrant?: boolean | undefined }) =>
      askForCalendarAccess(ctx, options),
    completeOnboarding: (): Promise<boolean> =>
      runRpcWithToast(ctx, { method: "system.completeOnboarding", params: {} }),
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
      }
      if (targetId !== undefined) openTarget(ctx, targetSection, targetId);
      if (channelId !== undefined) ctx.setActiveChannelId(channelId);
      if (targetSection === "chats" && targetId !== undefined) {
        ctx.focusChatMessage(targetId, threadParentId ?? null);
      }
    },
  };
}

function createAccessRequestActions(ctx: WorkspaceActionContext) {
  return {
    approveAccessRequest: (
      requestId: string,
      rights: AgentRights,
      icon: AgentIcon | undefined,
    ): Promise<boolean> => runApproveRequestAction(ctx, requestId, { rights, icon }),
    declineAccessRequest: (requestId: string): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "agents.declineRequest",
        params: { requestId },
        requiresConfirmation: false,
      }),
  };
}

export function createAgentAndSourceActions(ctx: WorkspaceActionContext) {
  return {
    changeAgent: (agentId: string, change: AgentChange, isWidening: boolean) => {
      void runPrivilegedAction(ctx, {
        method: "agents.change",
        params: { agentId, change },
        requiresConfirmation: isWidening,
      });
    },
    setAgentRevoked: (agentId: string, revoked: boolean): Promise<boolean> =>
      runPrivilegedAction(ctx, {
        method: "agents.setRevoked",
        params: { agentId, revoked },
        requiresConfirmation: !revoked,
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
    setAgentIcon: (agentId: string, icon: AgentIcon | undefined) => {
      void runPrivilegedAction(ctx, {
        method: "agents.setIcon",
        params: { agentId, icon },
        requiresConfirmation: false,
      });
    },
    ...createAccessRequestActions(ctx),
    connectAgent: (request: AgentRequest): Promise<boolean> => runConnectAgentAction(ctx, request),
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
