import { Dialog, DialogContent } from "@ui-sdk/react/dialog";
import { lazy, Suspense, useEffect, useRef } from "react";

import { useAgentCopyKeys } from "../lib/agentCopy.ts";
import { saveFirstRunStep } from "../lib/firstRun.ts";
import { useKeepSavedFiles } from "../lib/savedDraftEntries.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { CallOverlays } from "./calls/CallOverlays.tsx";
import { FeedbackHost } from "./feedback/FeedbackHost.tsx";
import { NewMessageWindow } from "./NewMessageWindow.tsx";
import { OnboardingOverlay } from "./OnboardingOverlay.tsx";
import { SearchWindow } from "./search/SearchWindow.tsx";
import { SettingsModal } from "./SettingsModal.tsx";
import { OverlayScrim } from "./ui/overlay-scrim.tsx";
import { ToastHost } from "./ui/toast-host.tsx";
import { WindowDividers } from "./WindowDividers.tsx";
import { WorkspaceModals } from "./WorkspaceModals.tsx";

const FirstRun = lazy(() =>
  import("./first-run/FirstRun.tsx").then((module) => ({ default: module.FirstRun })),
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

/** The account whose mail is on screen, which a new email is written from. */
function findOpenAccount(ws: Workspace): string | null {
  return ws.section === "inbox" ? (ws.activeMailFolder?.accountId ?? ws.accountFilter) : null;
}

async function finishOnboardingOverlay(
  ws: Workspace,
  section: "inbox" | "agents",
  expectedStep: Workspace["setupStep"],
  latestSetupStepRef: { readonly current: Workspace["setupStep"] },
): Promise<boolean> {
  const isCompleted = await ws.completeOnboarding();
  if (!isCompleted) return false;
  saveFirstRunStep(null);
  if (latestSetupStepRef.current !== expectedStep) return false;
  ws.setOnboardingDismissed(true);
  ws.setSetupStep(null);
  ws.setSection(section);
  return true;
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

function OpenNewMessage({ ws }: { readonly ws: Workspace }) {
  const { newMessage } = ws;
  if (newMessage === undefined) return null;
  return (
    <NewMessageWindow
      key={newMessage.sessionId}
      daemonMode={ws.snapshot?.mode ?? "local-fixtures"}
      accounts={ws.accounts}
      accountId={newMessage.shownAccountId ?? null}
      openedEmail={newMessage.email}
      allowSend={ws.snapshot?.allowSend ?? false}
      revision={ws.revision}
      contacts={ws.contacts}
      onStageEmail={ws.stageNewMail}
      onEnableSend={
        ws.snapshot?.mode === "local-fixtures"
          ? undefined
          : () => void ws.setSafetyMode({ allowSend: true })
      }
      onOpenMail={(inboxId) => ws.navigateTo("inbox", inboxId)}
      onBindEmail={(email) => ws.bindNewMessageEmail(newMessage.sessionId, email)}
      onStartAnother={ws.openCompose}
      onClose={() => ws.closeNewMessage(newMessage)}
    />
  );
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
          onDone={() => finishOnboardingOverlay(ws, "inbox", ws.setupStep, latestSetupStepRef)}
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
      <OpenNewMessage ws={ws} />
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
        <SearchWindow
          ws={ws}
          initialAccountId={findOpenAccount(ws) ?? undefined}
          onClose={() => ws.setActiveModal(null)}
        />
      )}
      {ws.activeModal === "settings" && (
        <SettingsModal ws={ws} onClose={() => ws.setActiveModal(null)} />
      )}
      <SetupOverlays ws={ws} />
      <ToastHost />
    </>
  );
}
