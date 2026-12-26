import { useEffect, useRef } from "react";

import { saveFirstRunStep } from "../lib/firstRun.ts";
import { useKeepSavedFiles } from "../lib/savedDrafts.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { CallLobby } from "./CallLobby.tsx";
import { FirstRun } from "./first-run/FirstRun.tsx";
import { OnboardingOverlay } from "./OnboardingOverlay.tsx";
import { SearchWindow } from "./search/SearchWindow.tsx";
import { OverlayScrim } from "./ui/overlay-scrim.tsx";
import { WorkspaceModals } from "./WorkspaceModals.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** The account whose mail is on screen, which a new email is written from. */
function findOpenAccount(ws: Workspace): string | null {
  return ws.section === "inbox" ? (ws.activeMailFolder?.accountId ?? ws.accountFilter) : null;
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
        look={ws.look}
        appIcon={ws.appIcon}
        unloadOnClose={ws.unloadOnClose}
        launchAtLogin={ws.launchAtLogin}
        isStayingOffline={ws.snapshot?.network?.isStayingOffline ?? false}
        workspaceLoaded={ws.snapshot !== null}
        daemonVersion={ws.snapshot?.daemonVersion ?? "0.2.2"}
        daemonMode={ws.snapshot?.mode ?? "local-fixtures"}
        safety={ws.snapshot}
        accounts={ws.accounts}
        contacts={ws.contacts}
        sources={ws.sources}
        notes={ws.notes}
        reminders={ws.reminders}
        outbox={ws.outbox}
        calendarEventId={ws.selectedEventId}
        calendarVisibility={ws.calendarVisibility}
        calendarEvent={ws.openedCalendarEvent}
        nowMs={ws.nowMs}
        revision={ws.revision}
        hiddenAccountIds={ws.calendarVisibility.hiddenAccountIds}
        onClose={() => ws.setActiveModal(null)}
        onChangeLook={ws.setLook}
        onChangeAppIcon={ws.setAppIcon}
        onChangeUnloadOnClose={ws.setUnloadOnClose}
        onChangeLaunchAtLogin={ws.setLaunchAtLogin}
        onStayOffline={ws.setStayOffline}
        onChangeSafetyMode={ws.setSafetyMode}
        onSaveCalendarEvent={ws.saveCalendarEvent}
        onSelectCalendarEvent={ws.setSelectedEventId}
        onDeleteCalendarEvent={ws.deleteCalendarEvent}
        onDiscardKeptEdit={ws.discardKeptEdit}
        onAnswerInCalendar={ws.openEventInCalendar}
        onJumpTo={ws.navigateTo}
        onWriteEmail={ws.openCompose}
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
      {ws.activeModal === "command-palette" && (
        <SearchWindow
          ws={ws}
          initialAccountId={findOpenAccount(ws) ?? undefined}
          onClose={() => ws.setActiveModal(null)}
        />
      )}
      <SetupOverlays ws={ws} />
    </>
  );
}
