import { useState } from "react";

import { openDesktopSystemSettings } from "../lib/desktopHost.ts";
import type {
  AccountSummary,
  CalendarSourceConfig,
  SystemPermissionsState,
} from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceCalendarPanelProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly initialConfig: CalendarSourceConfig;
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onRecheckPermissions: () => Promise<void>;
  readonly onUpdateAccount: (patch: {
    readonly accountId: string;
    readonly enabled?: boolean | undefined;
  }) => void;
  readonly onSaveReturn: (config: CalendarSourceConfig) => void;
  readonly onContinue: (config: CalendarSourceConfig) => void;
  readonly onSkip: () => void;
}

const FIXTURE_CAL_ITEMS = [
  { id: "work" as const, label: "Work · Tidewell", dot: "var(--ev-work-dot)" },
  { id: "personal" as const, label: "Personal · iCloud", dot: "var(--ev-personal-dot)" },
  { id: "teams" as const, label: "Teams meetings", dot: "var(--ev-teams-dot)" },
];

function LiveCalendarToggleList(props: {
  readonly calAccounts: ReadonlyArray<AccountSummary>;
  readonly enabledMap: Readonly<Record<string, boolean>>;
  readonly granted: boolean;
  readonly onToggle: (id: string) => void;
}) {
  if (props.calAccounts.length === 0) {
    return (
      <div className="mb-4 rounded-[11px] border border-hairline-strong bg-surface-subtle px-4 py-3 text-[13px] text-ink-muted">
        {props.granted
          ? "No Apple Calendars discovered yet."
          : "Allow Calendar access above to load your Apple Calendars."}
      </div>
    );
  }
  return (
    <div className="mb-4 max-h-[210px] overflow-y-auto rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {props.calAccounts.map((cal) => {
        const checked = props.enabledMap[cal.id] ?? cal.enabled;
        const showSource =
          cal.label.length > 0 && cal.label.toLowerCase() !== cal.displayName.toLowerCase();
        return (
          <div
            key={cal.id}
            className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
          >
            <span className="inline-flex min-w-0 items-center gap-2.5 text-ink">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: cal.color ?? "var(--ev-work-dot)" }}
                aria-hidden="true"
              />
              <span className="truncate font-medium">{cal.displayName}</span>
              {showSource && (
                <span className="truncate text-[11.5px] text-ink-muted">{cal.label}</span>
              )}
            </span>
            <CheckBox
              checked={checked}
              onChange={() => props.onToggle(cal.id)}
              label={cal.displayName}
              disabled={!props.granted}
            />
          </div>
        );
      })}
    </div>
  );
}

function FixtureCalendarToggleList(props: {
  readonly cals: CalendarSourceConfig["cals"];
  readonly granted: boolean;
  readonly onToggle: (key: keyof CalendarSourceConfig["cals"]) => void;
}) {
  return (
    <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {FIXTURE_CAL_ITEMS.map((cal) => (
        <div
          key={cal.id}
          className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
        >
          <span className="inline-flex items-center gap-2.5 text-ink">
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: cal.dot }}
              aria-hidden="true"
            />
            {cal.label}
          </span>
          <CheckBox
            checked={props.cals[cal.id]}
            onChange={() => props.onToggle(cal.id)}
            label={cal.label}
            disabled={!props.granted}
          />
        </div>
      ))}
    </div>
  );
}

function CalendarPermissionCard(props: {
  readonly isLive: boolean;
  readonly granted: boolean;
  readonly denied: boolean;
  readonly onAllow: () => void;
}) {
  return (
    <>
      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">Calendar permission</span>
        {props.granted && <span className="font-semibold text-ok">Access granted</span>}
      </div>
      <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <span className="font-medium text-ink">Apple Calendar on this Mac</span>
          {props.granted ? (
            <span className="text-[12px] font-semibold text-ok">Connected</span>
          ) : (
            <div className="inline-flex items-center gap-2">
              <ActionButton tone="secondary" size="sm" onClick={props.onAllow}>
                Allow access
              </ActionButton>
              {props.isLive && props.denied && (
                <ActionButton
                  tone="ghost"
                  size="sm"
                  onClick={() => void openDesktopSystemSettings("calendars")}
                >
                  System Settings
                </ActionButton>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function CalendarOverlapSection(props: {
  readonly mirrorBusy: boolean;
  readonly granted: boolean;
  readonly onChange: (next: boolean) => void;
}) {
  return (
    <>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
        Overlap &amp; privacy behavior
      </div>
      <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px] text-ink">
          <span>Mirror personal events as Busy on Work (hides titles)</span>
          <ToggleSwitch
            checked={props.mirrorBusy}
            onChange={props.onChange}
            label="Mirror personal events as Busy"
            disabled={!props.granted}
          />
        </div>
      </div>
    </>
  );
}

/** Apple Calendar EventKit setup panel listing every real local calendar and color. */
export function SourceCalendarPanel({
  daemonMode,
  permissions,
  accounts,
  initialConfig,
  fromSettings,
  onBack,
  onRecheckPermissions,
  onUpdateAccount,
  onSaveReturn,
  onContinue,
  onSkip,
}: SourceCalendarPanelProps) {
  const isLive = daemonMode === "live";
  const calAccounts = accounts.filter((a) => a.source === "calendar");
  const [fixtureGranted, setFixtureGranted] = useState(initialConfig.granted);
  const granted = isLive
    ? permissions.calendar === "granted" || permissions.calendar === "not_applicable"
    : fixtureGranted;
  const [cals, setCals] = useState(initialConfig.cals);
  const [enabledById, setEnabledById] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(calAccounts.map((cal) => [cal.id, cal.enabled])),
  );
  const [mirrorBusy, setMirrorBusy] = useState(initialConfig.mirrorBusy);

  const commitChanges = (): CalendarSourceConfig => {
    if (isLive) {
      for (const cal of calAccounts) {
        const next = enabledById[cal.id];
        if (next !== undefined && next !== cal.enabled) {
          onUpdateAccount({ accountId: cal.id, enabled: next });
        }
      }
    }
    return { granted, cals, mirrorBusy };
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 3}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Apple Calendar
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Reads macOS EventKit directly with zero sign-in and private cross-calendar overlap checks.
      </p>
      <CalendarPermissionCard
        isLive={isLive}
        granted={granted}
        denied={permissions.calendar === "denied"}
        onAllow={() => {
          if (isLive) void onRecheckPermissions();
          else setFixtureGranted(true);
        }}
      />
      <div className={granted ? "" : "pointer-events-none opacity-45"}>
        <div className="mb-1.5 flex items-center justify-between text-[12px]">
          <span className="font-semibold text-ink-muted">Calendars to include</span>
          {isLive && calAccounts.length > 0 && (
            <span className="text-ink-muted">{calAccounts.length} calendars</span>
          )}
        </div>
        {isLive ? (
          <LiveCalendarToggleList
            calAccounts={calAccounts}
            enabledMap={enabledById}
            granted={granted}
            onToggle={(id) =>
              setEnabledById((prev) => ({
                ...prev,
                [id]: !(prev[id] ?? calAccounts.find((c) => c.id === id)?.enabled ?? true),
              }))
            }
          />
        ) : (
          <FixtureCalendarToggleList
            cals={cals}
            granted={granted}
            onToggle={(key) => setCals((prev) => ({ ...prev, [key]: !prev[key] }))}
          />
        )}
        <CalendarOverlapSection
          mirrorBusy={mirrorBusy}
          granted={granted}
          onChange={setMirrorBusy}
        />
      </div>
      <SetupFooter
        onBack={onBack}
        onSkip={onSkip}
        onSaveReturn={() => onSaveReturn(commitChanges())}
        onContinue={() => onContinue(commitChanges())}
        continueLabel="Continue"
        disabledLabel="Allow access to continue"
        isDisabled={!granted}
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
