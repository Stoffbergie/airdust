import type { ConfiguredSourceId, SetupOrigin, SourceSetupId } from "../lib/workspaceTypes.ts";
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
  readonly onChangeStep: (step: SourceSetupId) => void;
  readonly onMarkConfigured: (sourceId: ConfiguredSourceId) => void;
  readonly onReturnToSettings: () => void;
  readonly onCloseToAgents: () => void;
  readonly onFinishOnboarding: () => void;
}

function AdditionalSourceStep({
  step,
  onBack,
  onSaveSource,
}: {
  readonly step: "notes" | "reminders" | "slack";
  readonly onBack: () => void;
  readonly onSaveSource: (source: "notes" | "reminders" | "slack") => void;
}) {
  if (step === "notes") {
    return <SourceNotesPanel onBack={onBack} onSave={() => onSaveSource("notes")} />;
  }
  if (step === "reminders") {
    return <SourceRemindersPanel onBack={onBack} onSave={() => onSaveSource("reminders")} />;
  }
  return <SourceSlackPanel onBack={onBack} onSave={() => onSaveSource("slack")} />;
}

export function OnboardingOverlay({
  step,
  origin,
  onChangeStep,
  onMarkConfigured,
  onReturnToSettings,
  onCloseToAgents,
  onFinishOnboarding,
}: OnboardingOverlayProps) {
  const fromSettings = origin === "settings";
  const handleBack = (previousStep: SourceSetupId) => {
    if (origin === "settings") {
      onReturnToSettings();
      return;
    }
    if (origin === "agents") {
      onCloseToAgents();
      return;
    }
    onChangeStep(previousStep);
  };

  switch (step) {
    case "choose":
      return <OnboardingChoosePanel onSelectStep={onChangeStep} onSkip={onFinishOnboarding} />;
    case "mail":
      return (
        <SourceMailPanel
          fromSettings={fromSettings}
          onBack={() => handleBack("choose")}
          onSaveReturn={() => {
            onMarkConfigured("mail");
            onReturnToSettings();
          }}
          onContinue={() => {
            onMarkConfigured("mail");
            onChangeStep("teams");
          }}
        />
      );
    case "teams":
      return (
        <SourceTeamsPanel
          fromSettings={fromSettings}
          onBack={() => handleBack("mail")}
          onSaveReturn={() => {
            onMarkConfigured("teams");
            onReturnToSettings();
          }}
          onContinue={() => {
            onMarkConfigured("teams");
            onChangeStep("calendar");
          }}
        />
      );
    case "calendar":
      return (
        <SourceCalendarPanel
          fromSettings={fromSettings}
          onBack={() => handleBack("teams")}
          onSaveReturn={() => {
            onMarkConfigured("calendar");
            onReturnToSettings();
          }}
          onContinue={() => {
            onMarkConfigured("calendar");
            onChangeStep("agent");
          }}
        />
      );
    case "notes":
    case "reminders":
    case "slack":
      return (
        <AdditionalSourceStep
          step={step}
          onBack={() => handleBack("choose")}
          onSaveSource={(source) => {
            onMarkConfigured(source);
            onReturnToSettings();
          }}
        />
      );
    case "agent":
      return (
        <ConnectAgentPanel
          showSteps={origin === "onboarding"}
          onBack={() => handleBack("calendar")}
          onFinish={origin === "agents" ? onCloseToAgents : onFinishOnboarding}
        />
      );
  }
}
