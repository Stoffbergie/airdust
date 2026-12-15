import { ArrowUpRightIcon } from "lucide-react";
import type * as React from "react";

import { useSetupController } from "../lib/useSetupController.ts";
import { SetupFullDiskAccessStep } from "./SetupFullDiskAccessStep.tsx";
import { SetupKeychainStep } from "./SetupKeychainStep.tsx";
import { SetupMediaStep } from "./SetupMediaStep.tsx";
import { SetupNotificationsStep } from "./SetupNotificationsStep.tsx";
import { Button } from "./ui/button.tsx";
import { GateScreen, type GateProgress } from "./ui/gate-screen.tsx";
import { SMALL_ICON } from "./ui/icons.tsx";

function TeamsUnavailableScreen({
  kind,
  onOpenTeams,
  onRecheck,
  onRelaunch,
}: {
  readonly kind: "teamsNotFound" | "unreadable";
  readonly onOpenTeams: () => void;
  readonly onRecheck: () => void;
  readonly onRelaunch: () => void;
}) {
  if (kind === "teamsNotFound") {
    return (
      <GateScreen
        title="Microsoft Teams isn’t set up"
        lead="Teamdust reads your signed-in Microsoft Teams session on this Mac. Open Microsoft Teams, sign in, then check again."
      >
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button tone="main" onClick={onOpenTeams}>
            <span>Open Microsoft Teams</span>
            <ArrowUpRightIcon {...SMALL_ICON} aria-hidden="true" />
          </Button>
          <Button tone="plain" onClick={onRecheck}>
            Check again
          </Button>
        </div>
      </GateScreen>
    );
  }
  return (
    <GateScreen
      title="Microsoft Teams data couldn’t be read"
      lead="Something stopped Teamdust from reading Microsoft Teams’ local session on this Mac. Quit and reopen Teamdust to try again."
    >
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button tone="main" onClick={onRelaunch} data-relaunch="">
          Quit and reopen
        </Button>
        <Button tone="plain" onClick={onRecheck}>
          Check again
        </Button>
      </div>
    </GateScreen>
  );
}

/**
 * Holds the app behind a calm, once-off macOS onboarding stepper until permissions and the local
 * Microsoft Teams session are verified, matching Maildust's EngineGate flow.
 */
export function SetupGate({ children }: { readonly children: React.ReactNode }) {
  const ctrl = useSetupController();

  if (ctrl.loading) {
    return <div className="h-full bg-ground app-drag" data-gate="" data-setup-loading="" />;
  }

  if (ctrl.status === null) {
    return children;
  }

  if (
    ctrl.activeStep === null &&
    (ctrl.status.teamsData === "teamsNotFound" || ctrl.status.teamsData === "unreadable")
  ) {
    return (
      <TeamsUnavailableScreen
        kind={ctrl.status.teamsData}
        onOpenTeams={ctrl.openTeams}
        onRecheck={ctrl.refreshStatus}
        onRelaunch={ctrl.relaunch}
      />
    );
  }

  if (ctrl.activeStep === null) {
    return children;
  }

  const progress: GateProgress | null =
    ctrl.sessionSteps.length > 1 ? { steps: ctrl.sessionSteps, current: ctrl.activeStep } : null;

  switch (ctrl.activeStep) {
    case "fullDiskAccess":
      return (
        <SetupFullDiskAccessStep
          done={ctrl.status.teamsData === "readable"}
          progress={progress}
          onOpenSettings={() => ctrl.openSettings("fullDiskAccess")}
          onRelaunch={ctrl.relaunch}
          onContinue={() => ctrl.continueStep("fullDiskAccess")}
        />
      );
    case "keychain":
      return (
        <SetupKeychainStep
          keychainCached={ctrl.status.keychainCached}
          unlocking={ctrl.unlocking}
          unlockError={ctrl.unlockError}
          session={ctrl.session}
          progress={progress}
          onUnlockKeychain={ctrl.unlockKeychain}
          onOpenTeams={ctrl.openTeams}
          onRecheck={() => {
            ctrl.refreshStatus();
            ctrl.probeSession();
          }}
          onContinue={() => ctrl.continueStep("keychain")}
        />
      );
    case "notifications":
      return (
        <SetupNotificationsStep
          appAllowance={ctrl.status.notifications.app}
          teamsAllowance={ctrl.status.notifications.teams}
          progress={progress}
          onAllowNotifications={ctrl.allowNotifications}
          onOpenTeamdustSettings={() => ctrl.openSettings("teamdustNotifications")}
          onOpenTeamsSettings={() => ctrl.openSettings("teamsNotifications")}
          onContinue={() => ctrl.continueStep("notifications")}
        />
      );
    case "media":
      return (
        <SetupMediaStep
          microphone={ctrl.status.microphone}
          camera={ctrl.status.camera}
          requesting={ctrl.requestingMedia}
          progress={progress}
          onRequestMedia={ctrl.requestMedia}
          onFinish={ctrl.finishSetup}
        />
      );
  }
}
