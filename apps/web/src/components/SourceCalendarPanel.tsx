import { useState } from "react";

import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceCalendarPanelProps {
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onSaveReturn: () => void;
  readonly onContinue: () => void;
}

const CAL_ITEMS = [
  { id: "work" as const, label: "Work · Tidewell", dot: "bg-[#536cc4]" },
  { id: "personal" as const, label: "Personal · iCloud", dot: "bg-[#997653]" },
  { id: "teams" as const, label: "Teams meetings", dot: "bg-[#647299]" },
];

export function SourceCalendarPanel({
  fromSettings,
  onBack,
  onSaveReturn,
  onContinue,
}: SourceCalendarPanelProps) {
  const [granted, setGranted] = useState(true);
  const [cals, setCals] = useState({ work: true, personal: true, teams: true });
  const [mirrorBusy, setMirrorBusy] = useState(false);

  const toggle = (key: keyof typeof cals) => {
    setCals((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 3}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Apple Calendar
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        See Apple Calendar and Teams invites on one timeline with private overlap checks.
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
            <button
              type="button"
              onClick={() => setGranted(true)}
              className="h-7 cursor-pointer rounded-[7px] border border-accent/35 bg-[var(--sheet-canvas)] px-3 text-[12px] font-semibold text-accent-deep"
            >
              Allow access
            </button>
          )}
        </div>
      </div>

      <div className={granted ? "" : "pointer-events-none opacity-45"}>
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Calendars to include</div>
        <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
          {CAL_ITEMS.map((cal) => (
            <div
              key={cal.id}
              className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] last:border-b-0"
            >
              <span className="inline-flex items-center gap-2.5 text-ink">
                <span className={`h-[9px] w-[9px] rounded-[3px] ${cal.dot}`} />
                {cal.label}
              </span>
              <CheckBox
                checked={cals[cal.id]}
                onChange={() => toggle(cal.id)}
                label={cal.label}
                disabled={!granted}
              />
            </div>
          ))}
        </div>

        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
          Clash &amp; privacy behavior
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
        </div>
      </div>

      <SetupFooter
        onBack={onBack}
        onSkip={onContinue}
        onSaveReturn={onSaveReturn}
        onContinue={onContinue}
        continueLabel="Continue"
        disabledLabel="Allow access to continue"
        isDisabled={!granted}
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
