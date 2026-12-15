import { ArrowUpRightIcon, BellIcon, BellOffIcon } from "lucide-react";
import { useState } from "react";

import type { DesktopNotificationAllowance } from "@teamdust/contracts";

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

interface SetupNotificationsStepProps {
  readonly appAllowance: DesktopNotificationAllowance;
  readonly teamsAllowance: DesktopNotificationAllowance;
  readonly progress: GateProgress | null;
  readonly onAllowNotifications: () => void;
  readonly onOpenTeamdustSettings: () => void;
  readonly onOpenTeamsSettings: () => void;
  readonly onContinue: () => void;
}

function resolveTeamsOffState(
  allowance: DesktopNotificationAllowance,
  confirmedOff: boolean,
): "on" | "off" | "unknown" {
  if (confirmedOff) return "off";
  if (allowance === "allowed") return "on";
  if (allowance === "denied" || allowance === "notAsked") return "off";
  return "unknown";
}

function outcomeMessage(
  appAllowance: DesktopNotificationAllowance,
  askedNow: boolean,
): string | null {
  if (appAllowance === "denied") {
    return "Notifications are turned off for Teamdust. You can enable them in System Settings.";
  }
  if (askedNow && appAllowance !== "allowed") {
    return "Choose Allow when macOS asks, or open System Settings if the prompt didn’t appear.";
  }
  return null;
}

function NotificationStepActions({
  appAllowance,
  teamsState,
  askedNow,
  openedTeamsSettings,
  onAllow,
  onOpenTeamdustSettings,
  onOpenTeamsSettings,
  onConfirmTeamsOff,
  onContinue,
}: {
  readonly appAllowance: DesktopNotificationAllowance;
  readonly teamsState: "on" | "off" | "unknown";
  readonly askedNow: boolean;
  readonly openedTeamsSettings: boolean;
  readonly onAllow: () => void;
  readonly onOpenTeamdustSettings: () => void;
  readonly onOpenTeamsSettings: () => void;
  readonly onConfirmTeamsOff: () => void;
  readonly onContinue: () => void;
}) {
  if (appAllowance === "denied") {
    return (
      <>
        <Button tone="main" onClick={onOpenTeamdustSettings}>
          <span>Open Notification settings</span>
          <ArrowUpRightIcon {...SMALL_ICON} aria-hidden="true" />
        </Button>
        <Button tone="plain" onClick={onContinue} data-continue="">
          Continue
        </Button>
      </>
    );
  }
  if (appAllowance !== "allowed") {
    return (
      <>
        <Button tone="main" onClick={onAllow}>
          Allow notifications
        </Button>
        {askedNow ? (
          <Button tone="soft" onClick={onOpenTeamdustSettings}>
            <span>Open Settings</span>
            <ArrowUpRightIcon {...SMALL_ICON} aria-hidden="true" />
          </Button>
        ) : null}
        <Button tone="plain" onClick={onContinue} data-skip="">
          Skip
        </Button>
      </>
    );
  }
  if (teamsState !== "off") {
    return (
      <>
        <Button tone="main" onClick={onOpenTeamsSettings}>
          <span>Open Teams settings</span>
          <ArrowUpRightIcon {...SMALL_ICON} aria-hidden="true" />
        </Button>
        {teamsState === "unknown" && openedTeamsSettings ? (
          <Button tone="soft" onClick={onConfirmTeamsOff}>
            I’ve turned them off
          </Button>
        ) : null}
        <Button tone="plain" onClick={onContinue} data-continue="">
          Continue
        </Button>
      </>
    );
  }
  return (
    <Button tone="main" onClick={onContinue} data-continue="">
      Continue
    </Button>
  );
}

/** Once-off notification setup step modeled on Maildust to avoid duplicate Teams alerts. */
export function SetupNotificationsStep({
  appAllowance,
  teamsAllowance,
  progress,
  onAllowNotifications,
  onOpenTeamdustSettings,
  onOpenTeamsSettings,
  onContinue,
}: SetupNotificationsStepProps) {
  const [askedNow, setAskedNow] = useState(false);
  const [openedTeamsSettings, setOpenedTeamsSettings] = useState(false);
  const [teamsConfirmedOff, setTeamsConfirmedOff] = useState(false);

  const appDone = appAllowance === "allowed";
  const teamsState = resolveTeamsOffState(teamsAllowance, teamsConfirmedOff);
  const teamsDone = teamsState === "off";
  const note = outcomeMessage(appAllowance, askedNow);

  return (
    <GateScreen
      title="Notifications for new messages"
      lead="Turn on notifications for Teamdust and turn them off for Microsoft Teams so each message only notifies once."
      progress={progress}
    >
      <GatePlate>
        <GateRow>
          <div className="flex min-w-0 items-center gap-2.5">
            <GateItemIcon>
              <BellIcon {...ICON} aria-hidden="true" />
            </GateItemIcon>
            <div className="flex min-w-0 flex-col">
              <span className="text-ui leading-[18px] font-medium text-fg">Teamdust</span>
              <span className="mt-0.5 text-meta text-muted">Allow notifications</span>
            </div>
          </div>
          <GateStatusCircle
            done={appDone}
            label={
              appDone ? "Teamdust notifications allowed" : "Teamdust notifications not yet allowed"
            }
          />
        </GateRow>

        <GateRow>
          <div className="flex min-w-0 items-center gap-2.5">
            <GateItemIcon>
              <BellOffIcon {...ICON} aria-hidden="true" />
            </GateItemIcon>
            <div className="flex min-w-0 flex-col">
              <span className="text-ui leading-[18px] font-medium text-fg">Microsoft Teams</span>
              <span className="mt-0.5 text-meta text-muted">Turn off notifications</span>
            </div>
          </div>
          <GateStatusCircle
            done={teamsDone}
            label={
              teamsDone
                ? "Microsoft Teams notifications off"
                : "Microsoft Teams notifications still on"
            }
          />
        </GateRow>
      </GatePlate>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <NotificationStepActions
          appAllowance={appAllowance}
          teamsState={teamsState}
          askedNow={askedNow}
          openedTeamsSettings={openedTeamsSettings}
          onAllow={() => {
            setAskedNow(true);
            onAllowNotifications();
          }}
          onOpenTeamdustSettings={onOpenTeamdustSettings}
          onOpenTeamsSettings={() => {
            setOpenedTeamsSettings(true);
            onOpenTeamsSettings();
          }}
          onConfirmTeamsOff={() => setTeamsConfirmedOff(true)}
          onContinue={onContinue}
        />
      </div>

      {note === null ? null : (
        <p className="mt-3 text-label text-pretty text-secondary" data-step-outcome="">
          {note}
        </p>
      )}
    </GateScreen>
  );
}
