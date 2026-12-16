import type {
  AccountSummary,
  ConfiguredSourceId,
  SetupOrigin,
  SourceConfigMap,
  SourceSetupId,
} from "../lib/workspaceTypes.ts";
import { ConnectAgentPanel } from "./ConnectAgentPanel.tsx";
import { OnboardingChoosePanel } from "./OnboardingChoosePanel.tsx";
import { SourceCalendarPanel } from "./SourceCalendarPanel.tsx";
import { SourceMailPanel } from "./SourceMailPanel.tsx";
import { SourceNotesPanel } from "./SourceNotesPanel.tsx";
import { SourceRemindersPanel } from "./SourceRemindersPanel.tsx";
import { SourceSlackPanel } from "./SourceSlackPanel.tsx";
import { SourceTeamsPanel } from "./SourceTeamsPanel.tsx";

interface OnboardingOverlayProps {
  readonly step: SourceSetupId;
  readonly origin: SetupOrigin;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly sourceConfigs: SourceConfigMap;
  readonly onChangeStep: (step: SourceSetupId) => void;
  readonly onSaveSourceConfig: <K extends ConfiguredSourceId>(
    sourceId: K,
    config: SourceConfigMap[K],
  ) => void;
  readonly onConnectAgent: (clientLabel: string, accountIds: ReadonlyArray<string>) => void;
  readonly onReturnToSettings: () => void;
  readonly onCloseToAgents: () => void;
  readonly onFinishOnboarding: () => void;
}

function AdditionalSourceStep({
  step,
  sourceConfigs,
  onBack,
  onSaveSourceConfig,
  onReturnToSettings,
}: {
  readonly step: "notes" | "reminders" | "slack";
  readonly sourceConfigs: SourceConfigMap;
  readonly onBack: () => void;
  readonly onSaveSourceConfig: OnboardingOverlayProps["onSaveSourceConfig"];
  readonly onReturnToSettings: () => void;
}) {
  if (step === "notes") {
    return (
      <SourceNotesPanel
        initialConfig={sourceConfigs.notes}
        onBack={onBack}
        onSave={(config) => {
          onSaveSourceConfig("notes", config);
          onReturnToSettings();
        }}
      />
    );
  }
  if (step === "reminders") {
    return (
      <SourceRemindersPanel
        initialConfig={sourceConfigs.reminders}
        onBack={onBack}
        onSave={(config) => {
          onSaveSourceConfig("reminders", config);
          onReturnToSettings();
        }}
      />
    );
  }
  return (
    <SourceSlackPanel
      initialConfig={sourceConfigs.slack}
      onBack={onBack}
      onSave={(config) => {
        onSaveSourceConfig("slack", config);
        onReturnToSettings();
      }}
    />
  );
}

export function OnboardingOverlay({
  step,
  origin,
  accounts,
  sourceConfigs,
  onChangeStep,
  onSaveSourceConfig,
  onConnectAgent,
  onReturnToSettings,
  onCloseToAgents,
  onFinishOnboarding,
}: OnboardingOverlayProps) {
  const fromSettings = origin === "settings";
  const handleBack = (previousStep: SourceSetupId) => {
    if (origin === "settings") onReturnToSettings();
    else if (origin === "agents") onCloseToAgents();
    else onChangeStep(previousStep);
  };

  switch (step) {
    case "choose":
      return <OnboardingChoosePanel onSelectStep={onChangeStep} onSkip={onFinishOnboarding} />;
    case "mail":
      return (
        <SourceMailPanel
          accounts={accounts}
          initialConfig={sourceConfigs.mail}
          fromSettings={fromSettings}
          onBack={() => handleBack("choose")}
          onSaveReturn={(config) => {
            onSaveSourceConfig("mail", config);
            onReturnToSettings();
          }}
          onContinue={(config) => {
            onSaveSourceConfig("mail", config);
            onChangeStep("teams");
          }}
        />
      );
    case "teams":
      return (
        <SourceTeamsPanel
          initialConfig={sourceConfigs.teams}
          fromSettings={fromSettings}
          onBack={() => handleBack("mail")}
          onSaveReturn={(config) => {
            onSaveSourceConfig("teams", config);
            onReturnToSettings();
          }}
          onContinue={(config) => {
            onSaveSourceConfig("teams", config);
            onChangeStep("calendar");
          }}
        />
      );
    case "calendar":
      return (
        <SourceCalendarPanel
          initialConfig={sourceConfigs.calendar}
          fromSettings={fromSettings}
          onBack={() => handleBack("teams")}
          onSaveReturn={(config) => {
            onSaveSourceConfig("calendar", config);
            onReturnToSettings();
          }}
          onContinue={(config) => {
            onSaveSourceConfig("calendar", config);
            onChangeStep("agent");
          }}
          onSkip={() => onChangeStep("agent")}
        />
      );
    case "notes":
    case "reminders":
    case "slack":
      return (
        <AdditionalSourceStep
          step={step}
          sourceConfigs={sourceConfigs}
          onBack={() => handleBack("choose")}
          onSaveSourceConfig={onSaveSourceConfig}
          onReturnToSettings={onReturnToSettings}
        />
      );
    case "agent":
      return (
        <ConnectAgentPanel
          accounts={accounts}
          showSteps={origin === "onboarding"}
          onBack={() => handleBack("calendar")}
          onSkip={origin === "agents" ? onCloseToAgents : onFinishOnboarding}
          onApprove={onConnectAgent}
        />
      );
  }
}
