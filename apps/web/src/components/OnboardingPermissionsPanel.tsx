import { Calendar, CheckCircle2, HardDrive, RefreshCw, RotateCw, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";

import {
  isDesktopHost,
  openDesktopSystemSettings,
  relaunchDesktopApp,
} from "../lib/desktopHost.ts";
import type { SystemPermissionsState } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";

interface OnboardingPermissionsPanelProps {
  readonly permissions: SystemPermissionsState;
  readonly fromSettings?: boolean | undefined;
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
        <CheckCircle2 size={14} strokeWidth={2.2} aria-hidden="true" />
        <span>Granted</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-muted">
      <ShieldAlert size={14} strokeWidth={2} aria-hidden="true" />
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
    <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      <div className="border-b border-hairline px-4 py-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <HardDrive size={16} strokeWidth={1.9} className="mt-0.5 shrink-0 text-ink-secondary" />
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
              tone="secondary"
              size="sm"
              onClick={() => void openDesktopSystemSettings("full-disk-access")}
            >
              Open Full Disk Access
            </ActionButton>
            {props.desktop && (
              <ActionButton tone="ghost" size="sm" onClick={() => void relaunchDesktopApp()}>
                <RotateCw size={12.5} strokeWidth={2} className="mr-1 inline" />
                Quit &amp; Reopen after toggling
              </ActionButton>
            )}
          </div>
        )}
      </div>

      <div className="px-4 py-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Calendar size={16} strokeWidth={1.9} className="mt-0.5 shrink-0 text-ink-secondary" />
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
            <ActionButton tone="secondary" size="sm" onClick={props.onAskForCalendar}>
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
  fromSettings = false,
  onRecheckPermissions,
  onAskForCalendar,
  onContinue,
  onSkip,
}: OnboardingPermissionsPanelProps) {
  const [checking, setChecking] = useState(false);
  const fdaGranted = permissions.fullDiskAccess !== "denied";
  const calGranted =
    permissions.calendar === "granted" || permissions.calendar === "not_applicable";
  const allGranted = fdaGranted && calGranted;

  useEffect(() => {
    if (allGranted) return;
    const timer = window.setInterval(() => {
      void onRecheckPermissions();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [allGranted, onRecheckPermissions]);

  const handleRecheck = async () => {
    setChecking(true);
    try {
      await onRecheckPermissions();
    } finally {
      setChecking(false);
    }
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 0}>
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
          <RefreshCw size={12} className={checking ? "animate-spin" : ""} />
          <span>{checking ? "Checking…" : "Re-check"}</span>
        </button>
      </div>

      <div className="mt-auto flex items-center justify-between pt-5">
        <ActionButton tone="ghost" size="md" onClick={onSkip}>
          {fromSettings ? "Close" : "Skip setup"}
        </ActionButton>
        <ActionButton tone="primary" size="lg" onClick={onContinue}>
          {fromSettings ? "Configure sources" : "Continue to sources"}
        </ActionButton>
      </div>
    </SourceSetupShell>
  );
}
