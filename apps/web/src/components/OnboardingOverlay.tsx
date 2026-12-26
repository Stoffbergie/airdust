import { useState } from "react";

import type { AgentRequest } from "../lib/agentSetup.ts";
import type {
  AccountSummary,
  ChatChannel,
  ConfiguredSourceId,
  NoteSummaryView,
  ReminderSummaryView,
  SetupOrigin,
  SourceConfigMap,
  SourceSetupId,
  SourceStatusSummary,
  SystemPermissionsState,
} from "../lib/workspaceTypes.ts";
import { ConnectAgentDialog } from "./ConnectAgentDialog.tsx";
import { OnboardingChoosePanel } from "./OnboardingChoosePanel.tsx";
import { OnboardingPermissionsPanel } from "./OnboardingPermissionsPanel.tsx";
import { SourceCalendarPanel } from "./SourceCalendarPanel.tsx";
import { SourceMailPanel } from "./SourceMailPanel.tsx";
import { SourceNotesPanel } from "./SourceNotesPanel.tsx";
import { SourceRemindersPanel } from "./SourceRemindersPanel.tsx";
import { SourceSlackPanel } from "./SourceSlackPanel.tsx";
import { SourceTeamsPanel } from "./SourceTeamsPanel.tsx";

interface OnboardingOverlayProps {
  readonly step: Exclude<SourceSetupId, "welcome">;
  readonly origin: SetupOrigin;
  readonly daemonMode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly firstSyncPending: boolean;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly sourceConfigs: SourceConfigMap;
  readonly onChangeStep: (step: SourceSetupId) => void;
  readonly onSaveSourceConfig: <K extends ConfiguredSourceId>(
    sourceId: K,
    config: SourceConfigMap[K],
  ) => void;
  readonly onUpdateAccount: (patch: {
    readonly accountId: string;
    readonly enabled?: boolean | undefined;
    readonly label?: string | undefined;
    readonly icon?: string | undefined;
  }) => void;
  readonly onRecheckPermissions: () => Promise<void>;
  readonly onAskForCalendar: () => Promise<void>;
  readonly onUnlockTeamsSession: () => Promise<boolean>;
  readonly onUnlockSlackSession: () => Promise<boolean>;
  readonly onConnectAgent: (request: AgentRequest) => Promise<void>;
  readonly onReturnToSettings: () => void;
  readonly onCloseToAgents: () => void;
  readonly onFinishOnboarding: () => void;
}

function AdditionalSourceStep(props: {
  readonly step: "notes" | "reminders" | "slack";
  readonly daemonMode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly sourceConfigs: SourceConfigMap;
  readonly fromSettings: boolean;
  readonly onUnlockSlackSession: () => Promise<boolean>;
  readonly onUpdateAccount: OnboardingOverlayProps["onUpdateAccount"];
  readonly onBack: () => void;
  readonly onSaveSourceConfig: OnboardingOverlayProps["onSaveSourceConfig"];
  readonly onReturnToSettings: () => void;
}) {
  if (props.step === "notes") {
    return (
      <SourceNotesPanel
        daemonMode={props.daemonMode}
        permissions={props.permissions}
        notes={props.notes}
        initialConfig={props.sourceConfigs.notes}
        fromSettings={props.fromSettings}
        onBack={props.onBack}
        onSave={(config) => {
          props.onSaveSourceConfig("notes", config);
          props.onReturnToSettings();
        }}
      />
    );
  }
  if (props.step === "reminders") {
    return (
      <SourceRemindersPanel
        daemonMode={props.daemonMode}
        permissions={props.permissions}
        reminders={props.reminders}
        initialConfig={props.sourceConfigs.reminders}
        fromSettings={props.fromSettings}
        onBack={props.onBack}
        onSave={(config) => {
          props.onSaveSourceConfig("reminders", config);
          props.onReturnToSettings();
        }}
      />
    );
  }
  return (
    <SourceSlackPanel
      daemonMode={props.daemonMode}
      accounts={props.accounts}
      channels={props.channels}
      initialConfig={props.sourceConfigs.slack}
      fromSettings={props.fromSettings}
      onUnlockSession={props.onUnlockSlackSession}
      onUpdateAccount={props.onUpdateAccount}
      onBack={props.onBack}
      onSave={(config) => {
        props.onSaveSourceConfig("slack", config);
        props.onReturnToSettings();
      }}
    />
  );
}

function CoreSourceStep(
  props: OnboardingOverlayProps & {
    readonly step: "mail" | "calendar" | "teams";
    readonly fromSettings: boolean;
    readonly openedFromChoose: boolean;
    readonly onBack: (previousStep: SourceSetupId) => void;
    readonly onSaveAndReturn: () => void;
    readonly onProceedStep: (next: SourceSetupId) => void;
  },
) {
  if (props.step === "mail") {
    return (
      <SourceMailPanel
        daemonMode={props.daemonMode}
        permissions={props.permissions}
        accounts={props.accounts}
        firstSyncPending={props.firstSyncPending}
        initialConfig={props.sourceConfigs.mail}
        fromSettings={props.fromSettings}
        onBack={() => props.onBack("choose")}
        onUpdateAccount={props.onUpdateAccount}
        onSaveReturn={(config) => {
          props.onSaveSourceConfig("mail", config);
          props.onSaveAndReturn();
        }}
        onContinue={(config) => {
          props.onSaveSourceConfig("mail", config);
          props.onProceedStep("calendar");
        }}
      />
    );
  }
  if (props.step === "calendar") {
    return (
      <SourceCalendarPanel
        daemonMode={props.daemonMode}
        permissions={props.permissions}
        accounts={props.accounts}
        initialConfig={props.sourceConfigs.calendar}
        fromSettings={props.fromSettings}
        onBack={() => props.onBack(props.openedFromChoose ? "choose" : "mail")}
        onAskForCalendar={props.onAskForCalendar}
        onUpdateAccount={props.onUpdateAccount}
        onSaveReturn={(config) => {
          props.onSaveSourceConfig("calendar", config);
          props.onSaveAndReturn();
        }}
        onContinue={(config) => {
          props.onSaveSourceConfig("calendar", config);
          props.onProceedStep("teams");
        }}
        onSkip={() => props.onProceedStep("teams")}
      />
    );
  }
  return (
    <SourceTeamsPanel
      daemonMode={props.daemonMode}
      accounts={props.accounts}
      channels={props.channels}
      initialConfig={props.sourceConfigs.teams}
      fromSettings={props.fromSettings}
      onUnlockSession={props.onUnlockTeamsSession}
      onUpdateAccount={props.onUpdateAccount}
      onBack={() => props.onBack(props.openedFromChoose ? "choose" : "calendar")}
      onSaveReturn={(config) => {
        props.onSaveSourceConfig("teams", config);
        props.onSaveAndReturn();
      }}
      onContinue={(config) => {
        props.onSaveSourceConfig("teams", config);
        props.onProceedStep("agent");
      }}
    />
  );
}

/** Coordinates macOS permissions, source configuration, and agent connection onboarding. */
export function OnboardingOverlay(props: OnboardingOverlayProps) {
  const [openedFromChoose, setOpenedFromChoose] = useState(false);
  const fromSettings = props.origin === "settings";
  const handleBack = (previousStep: SourceSetupId) => {
    setOpenedFromChoose(false);
    if (props.origin === "settings") props.onReturnToSettings();
    else if (props.origin === "agents") props.onCloseToAgents();
    else props.onChangeStep(previousStep);
  };
  const handleSaveReturn = () => {
    setOpenedFromChoose(false);
    if (props.origin === "settings") props.onReturnToSettings();
    else props.onChangeStep("choose");
  };
  const handleProceedStep = (next: SourceSetupId) => {
    setOpenedFromChoose(false);
    props.onChangeStep(next);
  };

  switch (props.step) {
    case "permissions":
      return (
        <OnboardingPermissionsPanel
          permissions={props.permissions}
          fromSettings={fromSettings}
          onRecheckPermissions={props.onRecheckPermissions}
          onAskForCalendar={props.onAskForCalendar}
          onContinue={() => handleProceedStep("choose")}
          onSkip={fromSettings ? props.onReturnToSettings : props.onFinishOnboarding}
        />
      );
    case "choose":
      return (
        <OnboardingChoosePanel
          sources={props.sources}
          permissions={props.permissions}
          onSelectStep={(next) => {
            setOpenedFromChoose(true);
            props.onChangeStep(next);
          }}
          onSkip={props.onFinishOnboarding}
        />
      );
    case "mail":
    case "calendar":
    case "teams":
      return (
        <CoreSourceStep
          {...props}
          step={props.step}
          fromSettings={fromSettings}
          openedFromChoose={openedFromChoose}
          onBack={handleBack}
          onSaveAndReturn={handleSaveReturn}
          onProceedStep={handleProceedStep}
        />
      );
    case "notes":
    case "reminders":
    case "slack":
      return (
        <AdditionalSourceStep
          step={props.step}
          daemonMode={props.daemonMode}
          permissions={props.permissions}
          accounts={props.accounts}
          notes={props.notes}
          reminders={props.reminders}
          channels={props.channels}
          sourceConfigs={props.sourceConfigs}
          fromSettings={fromSettings}
          onUnlockSlackSession={props.onUnlockSlackSession}
          onUpdateAccount={props.onUpdateAccount}
          onBack={() => handleBack("choose")}
          onSaveSourceConfig={props.onSaveSourceConfig}
          onReturnToSettings={handleSaveReturn}
        />
      );
    case "agent":
      return (
        <ConnectAgentDialog
          accounts={props.accounts}
          onBack={
            props.origin === "onboarding"
              ? () => handleBack(openedFromChoose ? "choose" : "teams")
              : undefined
          }
          onClose={props.origin === "agents" ? props.onCloseToAgents : props.onFinishOnboarding}
          onConnect={props.onConnectAgent}
        />
      );
  }
}
