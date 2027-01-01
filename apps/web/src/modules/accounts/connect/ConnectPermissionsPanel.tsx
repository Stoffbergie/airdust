import { useState } from "react";

import { ActionButton } from "../../../ui/controls/action-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import {
  isDesktopHost,
  openDesktopSystemSettings,
  relaunchDesktopApp,
} from "../../../window/desktopHost.ts";
import type { SystemPermissionsState } from "../../../workspace/workspaceTypes.ts";
import { usePermissionChecks } from "../usePermissionChecks.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";

interface OnboardingPermissionsPanelProps {
  readonly permissions: SystemPermissionsState;
  readonly onRecheckPermissions: () => Promise<void>;
  readonly onAskForCalendar: () => Promise<void>;
  readonly onContinue: () => void;
  readonly onSkip: () => void;
}

function PermissionStatusBadge({
  granted,
  deniedLabel,
}: {
  readonly granted: boolean;
  readonly deniedLabel: string;
}) {
  if (granted) {
    return (
      <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-ok">
        <Icon name="check-circle" size="small" />
        <span>Granted</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-muted">
      <Icon name="shield-alert" size="small" />
      <span>{deniedLabel}</span>
    </span>
  );
}

function PermissionsListCard(props: {
  readonly permissions: SystemPermissionsState;
  readonly fdaGranted: boolean;
  readonly calGranted: boolean;
  readonly desktop: boolean;
  readonly onAskForCalendar: () => void;
}) {
  return (
    <div className="mb-4 overflow-hidden rounded-[11px] bg-ink/4">
      <div className="border-b border-hairline px-4 py-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Icon name="drive" className="mt-0.5 text-ink-secondary" />
            <div>
              <div className="text-[14px] font-semibold text-ink">Full Disk Access</div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-ink-muted">
                Required by macOS to read Apple Mail accounts, messages, Apple Notes, and Reminders
                locally.
              </div>
            </div>
          </div>
          <PermissionStatusBadge granted={props.fdaGranted} deniedLabel="Required" />
        </div>
        {!props.fdaGranted && (
          <div className="mt-3 flex flex-wrap items-center gap-2 pl-[26px]">
            <ActionButton
              tone="soft"
              size="sm"
              onClick={() => void openDesktopSystemSettings("full-disk-access")}
            >
              Open Full Disk Access
            </ActionButton>
            {props.desktop && (
              <ActionButton tone="ghost" size="sm" onClick={() => void relaunchDesktopApp()}>
                <Icon name="refresh" size="tiny" className="mr-1 inline" />
                Quit &amp; Reopen after toggling
              </ActionButton>
            )}
          </div>
        )}
      </div>

      <div className="px-4 py-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Icon name="calendar" className="mt-0.5 text-ink-secondary" />
            <div>
              <div className="text-[14px] font-semibold text-ink">Apple Calendar</div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-ink-muted">
                Lets Airdust list all of your calendars, colors, and events via EventKit.
              </div>
            </div>
          </div>
          <PermissionStatusBadge
            granted={props.calGranted}
            deniedLabel={
              props.permissions.calendar === "denied" ? "Denied in Settings" : "Not granted"
            }
          />
        </div>
        {!props.calGranted && (
          <div className="mt-3 flex flex-wrap items-center gap-2 pl-[26px]">
            <ActionButton tone="soft" size="sm" onClick={props.onAskForCalendar}>
              Allow Calendar Access
            </ActionButton>
            <ActionButton
              tone="ghost"
              size="sm"
              onClick={() => void openDesktopSystemSettings("calendars")}
            >
              Open Calendar Privacy
            </ActionButton>
          </div>
        )}
      </div>
    </div>
  );
}

/** Real macOS TCC onboarding screen for Full Disk Access and Apple Calendar permissions. */
export function OnboardingPermissionsPanel({
  permissions,
  onRecheckPermissions,
  onAskForCalendar,
  onContinue,
  onSkip,
}: OnboardingPermissionsPanelProps) {
  const [checking, setChecking] = useState(false);
  const { canReadFiles: fdaGranted, canReadCalendars: calGranted } = usePermissionChecks(
    { permissions, recheckPermissions: onRecheckPermissions },
    { pollUnknownCalendar: true },
  );
  const allGranted = fdaGranted && calGranted;

  const handleRecheck = async () => {
    setChecking(true);
    try {
      await onRecheckPermissions();
    } finally {
      setChecking(false);
    }
  };

  return (
    <SourceSetupShell stepIndex={0}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Grant macOS permissions
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Airdust reads your local Apple Mail, Notes, Reminders, and Calendar directly on this Mac.
        Nothing is uploaded or sent to a server.
      </p>

      <PermissionsListCard
        permissions={permissions}
        fdaGranted={fdaGranted}
        calGranted={calGranted}
        desktop={isDesktopHost()}
        onAskForCalendar={() => void onAskForCalendar()}
      />

      <div className="flex items-center justify-between text-[12px] text-ink-muted">
        <span>
          {allGranted
            ? "All macOS permissions are active."
            : "After enabling Full Disk Access in System Settings, macOS asks to relaunch Airdust."}
        </span>
        <button
          type="button"
          onClick={() => void handleRecheck()}
          disabled={checking}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-ink-secondary hover:text-ink disabled:opacity-50"
        >
          <Icon name="refresh" size="tiny" className={checking ? "animate-spin" : ""} />
          <span>{checking ? "Checking…" : "Re-check"}</span>
        </button>
      </div>

      <div className="mt-auto flex items-center justify-between pt-5">
        <ActionButton tone="ghost" size="md" onClick={onSkip}>
          Skip setup
        </ActionButton>
        <ActionButton tone="primary" size="lg" onClick={onContinue}>
          Continue to sources
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
