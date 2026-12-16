import { useState } from "react";

import type { CalendarSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceCalendarPanelProps {
  readonly initialConfig: CalendarSourceConfig;
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onSaveReturn: (config: CalendarSourceConfig) => void;
  readonly onContinue: (config: CalendarSourceConfig) => void;
  readonly onSkip: () => void;
}

const CAL_ITEMS = [
  { id: "work" as const, label: "Work · Tidewell", dot: "var(--ev-work-dot)" },
  { id: "personal" as const, label: "Personal · iCloud", dot: "var(--ev-personal-dot)" },
  { id: "teams" as const, label: "Teams meetings", dot: "var(--ev-teams-dot)" },
];

function CalendarToggleList(props: {
  readonly cals: CalendarSourceConfig["cals"];
  readonly granted: boolean;
  readonly onToggle: (key: keyof CalendarSourceConfig["cals"]) => void;
}) {
  return (
    <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {CAL_ITEMS.map((cal) => (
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

/** Apple Calendar EventKit setup panel (`00d`) with live Busy Mirror preview. */
export function SourceCalendarPanel({
  initialConfig,
  fromSettings,
  onBack,
  onSaveReturn,
  onContinue,
  onSkip,
}: SourceCalendarPanelProps) {
  const [granted, setGranted] = useState(initialConfig.granted);
  const [cals, setCals] = useState(initialConfig.cals);
  const [mirrorBusy, setMirrorBusy] = useState(initialConfig.mirrorBusy);
  const currentConfig: CalendarSourceConfig = { granted, cals, mirrorBusy };

  const toggle = (key: keyof typeof cals) => {
    setCals((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 3}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Apple Calendar
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Reads macOS EventKit directly with zero sign-in and private cross-calendar overlap checks.
      </p>

      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">Calendar permission</span>
        {granted && <span className="font-semibold text-ok">Access granted</span>}
      </div>
      <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <span className="font-medium text-ink">Apple Calendar on this Mac</span>
          {granted ? (
            <span className="text-[12px] font-semibold text-ok">Connected</span>
          ) : (
            <ActionButton tone="secondary" size="sm" onClick={() => setGranted(true)}>
              Allow access
            </ActionButton>
          )}
        </div>
      </div>

      <div className={granted ? "" : "pointer-events-none opacity-45"}>
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Calendars to include</div>
        <CalendarToggleList cals={cals} granted={granted} onToggle={toggle} />

        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
          Overlap &amp; privacy behavior
        </div>
        <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
          <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px] text-ink">
            <span>Mirror personal events as Busy on Work (hides titles)</span>
            <ToggleSwitch
              checked={mirrorBusy}
              onChange={setMirrorBusy}
              label="Mirror personal events as Busy"
              disabled={!granted}
            />
          </div>
          {mirrorBusy && (
            <div className="flex items-center justify-between gap-3 border-t border-hairline bg-[var(--sheet-canvas)] px-4 py-2.5 text-[12px]">
              <span className="rounded-[6px] bg-[var(--ev-personal-bg)] px-2 py-1 font-medium text-[var(--ev-personal-fg)]">
                Personal: Dentist · 11:00
              </span>
              <span className="text-ink-muted">→ appears on Work as →</span>
              <span className="rounded-[6px] bg-[var(--ev-work-bg)] px-2 py-1 font-medium text-[var(--ev-work-fg)]">
                Work: Busy · 11:00
              </span>
            </div>
          )}
        </div>
      </div>

      <SetupFooter
        onBack={onBack}
        onSkip={onSkip}
        onSaveReturn={() => onSaveReturn(currentConfig)}
        onContinue={() => onContinue(currentConfig)}
        continueLabel="Continue"
        disabledLabel="Allow access to continue"
        isDisabled={!granted}
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
