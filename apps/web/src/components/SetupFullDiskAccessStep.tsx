import { ArrowUpRightIcon, ShieldCheckIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "./ui/button.tsx";
import {
  GateItemIcon,
  GatePlate,
  GateRow,
  GateScreen,
  GateStatusCircle,
  type GateProgress,
} from "./ui/gate-screen.tsx";
import { ICON, SMALL_ICON } from "./ui/icons.tsx";

interface SetupFullDiskAccessStepProps {
  readonly done: boolean;
  readonly progress: GateProgress | null;
  readonly onOpenSettings: () => void;
  readonly onRelaunch: () => void;
  readonly onContinue: () => void;
}

function FullDiskAccessActions({
  done,
  openedSettings,
  onOpenSettings,
  onRelaunch,
  onContinue,
}: {
  readonly done: boolean;
  readonly openedSettings: boolean;
  readonly onOpenSettings: () => void;
  readonly onRelaunch: () => void;
  readonly onContinue: () => void;
}) {
  if (done) {
    return (
      <Button tone="main" onClick={onContinue} data-continue="">
        Continue
      </Button>
    );
  }
  if (openedSettings) {
    return (
      <>
        <Button tone="main" onClick={onRelaunch} data-relaunch="">
          Quit and reopen Teamdust
        </Button>
        <Button tone="plain" onClick={onOpenSettings}>
          Open Settings again
        </Button>
      </>
    );
  }
  return (
    <>
      <Button tone="main" onClick={onOpenSettings}>
        <span>Open System Settings</span>
        <ArrowUpRightIcon {...SMALL_ICON} aria-hidden="true" />
      </Button>
      <Button tone="plain" onClick={onRelaunch} data-relaunch="">
        Quit and reopen
      </Button>
    </>
  );
}

/** First-run and recovery step guiding the user to grant Full Disk Access on macOS. */
export function SetupFullDiskAccessStep({
  done,
  progress,
  onOpenSettings,
  onRelaunch,
  onContinue,
}: SetupFullDiskAccessStepProps) {
  const [openedSettings, setOpenedSettings] = useState(false);

  const handleOpenSettings = () => {
    setOpenedSettings(true);
    onOpenSettings();
  };

  return (
    <GateScreen
      title="Allow Full Disk Access"
      lead="Teamdust reads your signed-in Microsoft Teams session locally on this Mac. Nothing is uploaded and you never sign in again."
      progress={progress}
    >
      <GatePlate>
        <GateRow>
          <div className="flex min-w-0 items-center gap-2.5">
            <GateItemIcon>
              <ShieldCheckIcon {...ICON} aria-hidden="true" />
            </GateItemIcon>
            <div className="flex min-w-0 flex-col">
              <span className="text-ui leading-[18px] font-medium text-fg">Teamdust</span>
              <span className="mt-0.5 truncate text-meta text-muted">
                Privacy &amp; Security › Full Disk Access
              </span>
            </div>
          </div>
          <GateStatusCircle
            done={done}
            label={done ? "Full Disk Access granted" : "Full Disk Access required"}
          />
        </GateRow>
      </GatePlate>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <FullDiskAccessActions
          done={done}
          openedSettings={openedSettings}
          onOpenSettings={handleOpenSettings}
          onRelaunch={onRelaunch}
          onContinue={onContinue}
        />
      </div>

      {openedSettings && !done ? (
        <p className="mt-3 text-label text-pretty text-secondary">
          Turn on Teamdust in Full Disk Access, then quit and reopen so macOS applies it.
        </p>
      ) : null}
    </GateScreen>
  );
}
