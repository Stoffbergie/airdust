import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  AgentChange,
  AgentIcon,
  CalendarEventMutationInput,
  ConfiguredSourceId,
  RsvpHorizonView,
  RsvpStatus,
  SafetySwitches,
  SourceConfigPatch,
} from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { askForCalendarAccess, recheckPermissions } from "../modules/accounts/permissionActions.ts";
import {
  runApproveRequestAction,
  runConnectAgentAction,
  runPrivilegedAction,
} from "../modules/accounts/privilegedActions.ts";
import type { RequestAnswer } from "../modules/agents/accessRequests.ts";
import type { AgentRequest } from "../modules/agents/agentSetup.ts";
import { changeMark, readMarkedItem } from "../modules/inbox/inboxMarks.ts";
import { tell } from "../window/headerNotices.ts";
import { showFailure } from "../window/notices.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";
import type { JumpPlace, NavSection } from "./workspaceTypes.ts";

export async function runRpcAndTell(
  ctx: WorkspaceActionContext,
  options: {
    readonly method: string;
    readonly params: Record<string, unknown>;
    /** What to say when it fails for a reason nobody foresaw. */
    readonly failure: string;
    readonly toldText?: string | undefined;
  },
): Promise<boolean> {
  try {
    await callDaemonRpc(options.method, options.params);
    await ctx.refreshSnapshot();
    if (options.toldText !== undefined) tell(options.toldText);
    return true;
  } catch (err) {
    showFailure(err, options.failure);
    return false;
  }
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
  failure: string,
  change: () => Promise<unknown>,
): Promise<boolean> {
  let wasTaken = true;
  try {
    await change();
  } catch (err) {
    wasTaken = false;
    showFailure(err, failure);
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
        const isSaved = await runRpcAndTell(ctx, {
          method: "calendar.setRsvp",
          failure: "Your answer was not sent",
          params: { inviteId, status },
          toldText: `RSVP "${status}" staged locally (no-send)`,
        });
        if (!isSaved) return;
        await reloadHorizon(ctx, inviteId).catch((err: unknown) =>
          showFailure(err, "Your answer is saved, but the invitation still shows the old one"),
        );
      })();
    },
    askOrganizer: (question: MeetingQuestion): Promise<boolean> =>
      changeAsk(ctx, question.inviteId, "Your question was not sent", () =>
        callDaemonRpc("calendar.askOrganizer", { ...question }),
      ),
    takeBackAsk: async (inviteId: string, outboxId: string): Promise<void> => {
      await changeAsk(ctx, inviteId, "Your question could not be taken back", async () => {
        const { cancelled } = await callDaemonRpc<{ readonly cancelled: boolean }>(
          "calendar.takeBackAsk",
          { outboxId },
        );
        if (!cancelled) throw new KnownFailure("This question can no longer be undone");
      });
    },
    openEventInCalendar: async (eventId: string): Promise<void> => {
      try {
        await callDaemonRpc("calendar.openEvent", { eventId });
      } catch (err) {
        showFailure(err, "Calendar did not open");
      }
    },
    saveCalendarEvent: (input: CalendarEventMutationInput): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "calendar.upsertEvent",
        failure: "The event was not saved",
        params: { ...input },
        toldText: input.id !== undefined ? "Event updated" : "Event created",
      }),
    deleteCalendarEvent: (eventId: string): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "calendar.deleteEvent",
        failure: "The event was not deleted",
        params: { eventId },
        toldText: "Event deleted",
      }),
    discardKeptEdit: (eventId: string): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "calendar.discardKeptEdit",
        failure: "The change was not discarded",
        params: { eventId },
        toldText: "Change discarded",
      }),
  };
}

function createAppleMailActions(ctx: WorkspaceActionContext) {
  return {
    showAppleMail: (isShown: boolean): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "mail.setAppShown",
        failure: "Apple Mail could not be shown or hidden",
        params: { isShown },
      }),
    restartAppleMail: (): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "mail.restartApp",
        failure: "Apple Mail could not be restarted",
        params: {},
        toldText: "Apple Mail restarted",
      }),
  };
}

/** Opens one thing in a part of Airdust that only needs its id. */
function openTarget(ctx: WorkspaceActionContext, section: NavSection, targetId: string): void {
  if (section === "calendar") ctx.openCalendarEvent(targetId);
  if (section === "reminders") ctx.openReminder(targetId);
}

function createSystemAndAccountActions(ctx: WorkspaceActionContext) {
  return {
    saveSourceConfig: <K extends ConfiguredSourceId>(
      sourceId: K,
      patch: SourceConfigPatch<K>,
    ): Promise<boolean> =>
      runRpcAndTell(ctx, {
        method: "sources.saveConfig",
        failure: "This setting was not saved",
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
      runRpcAndTell(ctx, {
        method: "system.completeOnboarding",
        failure: "The setup could not be finished",
        params: {},
      }),
    navigateTo: (
      targetSection: JumpPlace,
      targetId?: string,
      channelId?: string,
      threadParentId?: string,
    ) => {
      if (targetSection === "agents") {
        ctx.setSelectedAgentId(targetId ?? "");
        ctx.openSettings("agents");
        return;
      }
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
    approveAccessRequests: (answers: ReadonlyArray<RequestAnswer>): Promise<boolean> =>
      runApproveRequestAction(ctx, answers),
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
        toldText: "Updated safety settings",
      }),
    ...createSystemAndAccountActions(ctx),
  };
}

/** Puts a flag on a conversation or takes it off, and shows that at once. */
export async function toggleFlag(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const item = ctx.findItem(id);
  const store = () =>
    runRpcAndTell(ctx, {
      method: "inbox.flag",
      failure: "The flag could not be changed",
      params: { id },
    });
  if (item === null || item === undefined) await store();
  else await changeMark(item, { name: "flagged", isOn: !readMarkedItem(item).flagged }, store);
}
