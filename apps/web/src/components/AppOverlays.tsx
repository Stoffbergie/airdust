import { useEffect, useRef } from "react";

import type { CalendarEventMutationInput, WrittenText } from "@airdust/contracts";

import type { ForwardedOriginal } from "../lib/composeHelpers.ts";
import { saveFirstRunStep } from "../lib/firstRun.ts";
import { useKeepSavedFiles } from "../lib/savedDrafts.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import type { AttachedFileItem } from "../lib/workspaceTypes.ts";
import { CallLobby } from "./CallLobby.tsx";
import { FirstRun } from "./first-run/FirstRun.tsx";
import { OnboardingOverlay } from "./OnboardingOverlay.tsx";
import { OverlayScrim } from "./ui/overlay-scrim.tsx";
import { WorkspaceModals } from "./WorkspaceModals.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function stageComposedEmail(
  ws: Workspace,
  input: {
    readonly sendId: string;
    readonly accountId: string;
    readonly target: string;
    readonly cc: string;
    readonly bcc: string;
    readonly subject: string;
    readonly body: string;
    readonly written?: WrittenText | undefined;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
    readonly original?: ForwardedOriginal | undefined;
    readonly withSignature?: boolean | undefined;
  },
): Promise<boolean> {
  return ws.stageNewMail({
    sendId: input.sendId,
    accountId: input.accountId,
    to: input.target,
    cc: input.cc,
    bcc: input.bcc,
    subject: input.subject,
    body: input.body,
    written: input.written,
    attachments: input.attachments,
    original: input.original,
    withSignature: input.withSignature,
  });
}

/** Saves an event and switches on the calendar chosen for it, so the event does not vanish. */
async function saveEventAndShow(ws: Workspace, input: CalendarEventMutationInput) {
  const isSaved = await ws.saveCalendarEvent(input);
  if (isSaved && input.accountId !== undefined) {
    ws.calendarVisibility.setAccountsVisible([input.accountId], true);
  }
  return isSaved;
}

function openChannel(ws: Workspace, channelId: string): void {
  ws.setActiveChannelId(channelId);
  ws.setActiveThreadParentId(null);
  ws.setSection("chats");
}

async function finishOnboardingOverlay(
  ws: Workspace,
  section: "inbox" | "agents",
  expectedStep: Workspace["setupStep"],
  latestSetupStepRef: { readonly current: Workspace["setupStep"] },
): Promise<void> {
  const isCompleted = await ws.completeOnboarding();
  if (!isCompleted) return;
  saveFirstRunStep(null);
  if (latestSetupStepRef.current !== expectedStep) return;
  ws.setOnboardingDismissed(true);
  ws.setSetupStep(null);
  ws.setSection(section);
}

async function connectOnboardingAgent(
  ws: Workspace,
  request: Parameters<Workspace["connectAgent"]>[0],
): Promise<void> {
  if (!(await ws.connectAgent(request))) return;
  if (await ws.completeOnboarding()) saveFirstRunStep(null);
  ws.setOnboardingDismissed(true);
  ws.setSetupStep(null);
  ws.setSection("agents");
}

/** The account whose mail is on screen, which a new email is written from. */
function findOpenAccount(ws: Workspace): string | null {
  return ws.section === "inbox" ? (ws.activeMailFolder?.accountId ?? ws.accountFilter) : null;
}

function OpenCallLobby({ ws }: { readonly ws: Workspace }) {
  const { lobbyCall, snapshot, nowMs, revision } = ws;
  if (lobbyCall === null) return null;
  const fixedNowMs = snapshot?.mode === "local-fixtures" ? nowMs : undefined;
  return (
    <CallLobby
      key={lobbyCall.eventId}
      call={lobbyCall}
      fixedNowMs={fixedNowMs}
      revision={revision}
    />
  );
}

function SetupOverlays({ ws }: { readonly ws: Workspace }) {
  const latestSetupStepRef = useRef(ws.setupStep);
  useEffect(() => {
    latestSetupStepRef.current = ws.setupStep;
  }, [ws.setupStep]);
  if (ws.setupStep === "welcome") {
    return <FirstRun {...ws} onDone={() => ws.setSetupStep("choose")} />;
  }
  if (ws.setupStep === null || ws.sourceConfigs === null) return null;
  return (
    <OnboardingOverlay
      step={ws.setupStep}
      origin={ws.setupOrigin}
      daemonMode={ws.daemonMode}
      permissions={ws.permissions}
      accounts={ws.accounts}
      firstSyncPending={ws.snapshot?.firstSyncPending ?? false}
      sources={ws.sources}
      notes={ws.notes}
      reminders={ws.reminders}
      channels={ws.channels}
      sourceConfigs={ws.sourceConfigs}
      onChangeStep={ws.setSetupStep}
      onSaveSourceConfig={ws.saveSourceConfig}
      onUpdateAccount={ws.updateAccount}
      onRecheckPermissions={ws.recheckPermissions}
      onAskForCalendar={() => ws.askForCalendarAccess().then(() => undefined)}
      onUnlockTeamsSession={ws.unlockTeamsSession}
      onUnlockSlackSession={ws.unlockSlackSession}
      onConnectAgent={(request) => connectOnboardingAgent(ws, request)}
      onReturnToSettings={() => {
        ws.setOnboardingDismissed(true);
        ws.setSetupStep(null);
        ws.setActiveModal("settings");
      }}
      onCloseToAgents={() => {
        ws.setSetupStep(null);
        ws.setSection("agents");
      }}
      onFinishOnboarding={() =>
        void finishOnboardingOverlay(ws, "inbox", ws.setupStep, latestSetupStepRef)
      }
    />
  );
}

/** Global overlay coordinator wiring all modals and onboarding steps to live daemon state. */
export function AppOverlays({ ws }: { readonly ws: Workspace }) {
  useKeepSavedFiles(ws.snapshot !== null);
  return (
    <>
      <OpenCallLobby ws={ws} />
      <OverlayScrim />
      <WorkspaceModals
        activeModal={ws.activeModal}
        composedEmail={ws.composedEmail}
        look={ws.look}
        appIcon={ws.appIcon}
        unloadOnClose={ws.unloadOnClose}
        launchAtLogin={ws.launchAtLogin}
        workspaceLoaded={ws.snapshot !== null}
        daemonVersion={ws.snapshot?.daemonVersion ?? "0.2.2"}
        daemonMode={ws.snapshot?.mode ?? "local-fixtures"}
        safety={ws.snapshot}
        accounts={ws.accounts}
        accountId={findOpenAccount(ws)}
        channels={ws.channels}
        revision={ws.revision}
        contacts={ws.contacts}
        sources={ws.sources}
        notes={ws.notes}
        reminders={ws.reminders}
        outbox={ws.outbox}
        recentItems={ws.inboxItems}
        calendarEventId={ws.selectedEventId}
        calendarEvent={ws.openedCalendarEvent}
        nowMs={ws.nowMs}
        hiddenAccountIds={ws.calendarVisibility.hiddenAccountIds}
        onSearch={ws.searchGlobal}
        onClose={() => ws.setActiveModal(null)}
        onChangeLook={ws.setLook}
        onChangeAppIcon={ws.setAppIcon}
        onChangeUnloadOnClose={ws.setUnloadOnClose}
        onChangeLaunchAtLogin={ws.setLaunchAtLogin}
        onChangeSafetyMode={ws.setSafetyMode}
        onChangeRsvp={ws.setInviteRsvp}
        onSaveCalendarEvent={(input) => saveEventAndShow(ws, input)}
        onDeleteCalendarEvent={ws.deleteCalendarEvent}
        onDiscardKeptEdit={ws.discardKeptEdit}
        onAnswerInCalendar={ws.openEventInCalendar}
        onJumpTo={ws.navigateTo}
        onOpenChannel={(channelId) => openChannel(ws, channelId)}
        onOpenCompose={() => ws.setActiveModal("compose")}
        onStageEmail={(input) => stageComposedEmail(ws, input)}
        onOpenSourceSetup={(src) => {
          ws.setActiveModal(null);
          ws.setSetupOrigin(src === "choose" ? "onboarding" : "settings");
          ws.setSetupStep(src);
        }}
        onSnoozeCurrent={(label, wakeAt) => {
          const targetId = ws.snoozeTargetId ?? ws.selectedInboxItem?.id ?? null;
          if (targetId !== null) ws.snoozeItem(targetId, label, wakeAt);
          ws.setSnoozeTargetId(null);
        }}
      />
      <SetupOverlays ws={ws} />
    </>
  );
}
