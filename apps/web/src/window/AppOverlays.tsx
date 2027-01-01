import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { lazy, Suspense, useEffect, useRef } from "react";

import { OnboardingOverlay } from "../modules/accounts/connect/ConnectOverlay.tsx";
import {
  connectOnboardingAgent,
  finishOnboardingOverlay,
  useNewcomer,
} from "../modules/accounts/connect/setupOverlay.ts";
import { useAgentCopyKeys } from "../modules/agents/agentCopy.ts";
import { CallOverlays } from "../modules/calls/CallOverlays.tsx";
import { FeedbackHost } from "../modules/feedback/FeedbackHost.tsx";
import { SearchWindow } from "../modules/search/SearchWindow.tsx";
import { SettingsModal } from "../modules/settings/SettingsModal.tsx";
import { useKeepSavedFiles } from "../modules/writing/drafts/savedDraftEntries.ts";
import { NewMessageWindow } from "../modules/writing/newMessage/NewMessageWindow.tsx";
import { OverlayScrim } from "../ui/popups/overlay-scrim.tsx";
import type { useAirdustWorkspace } from "../workspace/useAirdustWorkspace.ts";
import { WindowDividers } from "./WindowDividers.tsx";
import { WorkspaceModals } from "./WorkspaceModals.tsx";

const FirstRun = lazy(() =>
  import("../modules/firstRun/FirstRun.tsx").then((module) => ({ default: module.FirstRun })),
);

type Workspace = ReturnType<typeof useAirdustWorkspace>;

/** Covers the window and holds the keyboard until the welcome is there. */
function FirstRunCover() {
  return (
    <Dialog open>
      <DialogContent className="first-run" aria-label="Welcome">
        <div className="airdust-drag-region absolute inset-x-0 top-0 h-[52px]" />
      </DialogContent>
    </Dialog>
  );
}

/** Waits for the assistant that the person sets up. */
function NewcomerWatch({ ws }: { readonly ws: Workspace }) {
  useNewcomer(ws);
  return null;
}

function SetupOverlays({ ws }: { readonly ws: Workspace }) {
  const latestSetupStepRef = useRef(ws.setupStep);
  useEffect(() => {
    latestSetupStepRef.current = ws.setupStep;
  }, [ws.setupStep]);
  if (ws.setupStep === "welcome") {
    return (
      <Suspense fallback={<FirstRunCover />}>
        <FirstRun
          ws={ws}
          onDone={() => finishOnboardingOverlay(ws, ws.setupStep, latestSetupStepRef)}
        />
      </Suspense>
    );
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
      onSaveSourceConfig={(sourceId, patch) => void ws.saveSourceConfig(sourceId, patch)}
      onUpdateAccount={(patch) => void ws.updateAccount(patch)}
      onRecheckPermissions={ws.recheckPermissions}
      onAskForCalendar={() => ws.askForCalendarAccess().then(() => undefined)}
      onUnlockTeamsSession={ws.unlockTeamsSession}
      onUnlockSlackSession={ws.unlockSlackSession}
      onConnectAgent={(request) => connectOnboardingAgent(ws, request)}
      onCloseToAgents={() => {
        ws.setSetupStep(null);
        ws.openSettings("agents");
      }}
      onFinishOnboarding={() => void finishOnboardingOverlay(ws, ws.setupStep, latestSetupStepRef)}
    />
  );
}

/** Global overlay coordinator wiring all modals and onboarding steps to live daemon state. */
export function AppOverlays({ ws }: { readonly ws: Workspace }) {
  useAgentCopyKeys();
  useKeepSavedFiles(ws.snapshot !== null);
  return (
    <>
      <WindowDividers ws={ws} />
      <CallOverlays ws={ws} />
      <FeedbackHost
        isOffline={ws.snapshot?.network?.state === "offline"}
        version={ws.snapshot?.daemonVersion ?? ""}
      />
      <OverlayScrim />
      {ws.newMessage !== undefined && (
        <NewMessageWindow key={ws.newMessage.sessionId} ws={ws} newMessage={ws.newMessage} />
      )}
      <WorkspaceModals
        activeModal={ws.activeModal}
        daemonMode={ws.snapshot?.mode ?? "local-fixtures"}
        safety={ws.snapshot}
        accounts={ws.accounts}
        contacts={ws.contacts}
        sources={ws.sources}
        calendarEventId={ws.selectedEventId}
        calendarVisibility={ws.calendarVisibility}
        calendarEvent={ws.openedCalendarEvent}
        nowMs={ws.nowMs}
        revision={ws.revision}
        hiddenAccountIds={ws.calendarVisibility.hiddenAccountIds}
        onClose={() => ws.setActiveModal(null)}
        onChangeSafetyMode={ws.setSafetyMode}
        onSaveCalendarEvent={ws.saveCalendarEvent}
        onSelectCalendarEvent={ws.setSelectedEventId}
        onDeleteCalendarEvent={ws.deleteCalendarEvent}
        onDiscardKeptEdit={ws.discardKeptEdit}
        onAnswerInCalendar={ws.openEventInCalendar}
        onJumpTo={ws.navigateTo}
        onWriteEmail={ws.openCompose}
        onSnoozeCurrent={(label, wakeAt) => {
          const targetId = ws.snoozeTargetId ?? ws.selectedInboxItem?.id ?? null;
          if (targetId !== null) ws.snoozeItem(targetId, label, wakeAt);
          ws.setSnoozeTargetId(null);
        }}
      />
      {ws.activeModal === "command-palette" && (
        <SearchWindow ws={ws} onClose={() => ws.setActiveModal(null)} />
      )}
      {ws.activeModal === "settings" && (
        <SettingsModal ws={ws} onClose={() => ws.setActiveModal(null)} />
      )}
      <SetupOverlays ws={ws} />
      {ws.setupStep !== null && ws.setupStep !== "welcome" && <NewcomerWatch ws={ws} />}
    </>
  );
}
