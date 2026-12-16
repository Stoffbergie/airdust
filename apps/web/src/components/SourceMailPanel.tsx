import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useState } from "react";

import type { MailSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceMailPanelProps {
  readonly initialConfig: MailSourceConfig;
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onSaveReturn: (config: MailSourceConfig) => void;
  readonly onContinue: (config: MailSourceConfig) => void;
}

const START_OPTIONS = [
  {
    id: "zero" as const,
    title: "Start from zero",
    desc: "Only new mail lands in Inbox; 14,280 older messages stay searchable.",
  },
  {
    id: "unread" as const,
    title: "Bring unread mail",
    desc: "Show your current unread messages right away.",
  },
];

export function SourceMailPanel({
  initialConfig,
  fromSettings,
  onBack,
  onSaveReturn,
  onContinue,
}: SourceMailPanelProps) {
  const [workEnabled, setWorkEnabled] = useState(initialConfig.workEnabled);
  const [personalEnabled, setPersonalEnabled] = useState(initialConfig.personalEnabled);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [hideDock, setHideDock] = useState(initialConfig.hideDock);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);
  const currentConfig: MailSourceConfig = {
    workEnabled,
    personalEnabled,
    startMode,
    hideDock,
    silenceBanners,
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 1}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Apple Mail
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Reads your local Mail store directly. Nothing is moved, deleted, or uploaded.
      </p>

      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">Accounts to include</span>
        <span className="font-semibold text-ok">Full Disk Access granted</span>
      </div>
      <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px]">
          <span className="font-medium text-ink">
            dirk@tidewell.co <span className="ml-1.5 font-normal text-ink-muted">Work</span>
          </span>
          <CheckBox checked={workEnabled} onChange={setWorkEnabled} label="dirk@tidewell.co" />
        </div>
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <span className="font-medium text-ink">
            dirk@stoffberg.dev <span className="ml-1.5 font-normal text-ink-muted">Personal</span>
          </span>
          <CheckBox
            checked={personalEnabled}
            onChange={setPersonalEnabled}
            label="dirk@stoffberg.dev"
          />
        </div>
      </div>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Inbox starting point</div>
      <RadioGroup
        aria-label="Inbox starting point"
        value={startMode}
        onValueChange={(next) => {
          if (next === "zero" || next === "unread") {
            setStartMode(next);
          }
        }}
        className="mb-4 grid grid-cols-2 gap-2"
      >
        {START_OPTIONS.map((opt) => (
          <Radio
            key={opt.id}
            value={opt.id}
            className="cursor-pointer rounded-[10px] border-[1.5px] border-hairline-strong bg-[var(--sheet-canvas)] p-3 text-left transition-colors data-[checked]:border-accent data-[checked]:bg-surface-selected"
          >
            <div className="text-[13.5px] font-semibold text-ink">{opt.title}</div>
            <div className="mt-1 text-[12px] leading-[17px] text-ink-muted">{opt.desc}</div>
          </Radio>
        ))}
      </RadioGroup>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Quiet Apple Mail</div>
      <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] text-ink">
          <span>Hide Apple Mail from Dock while syncing</span>
          <ToggleSwitch checked={hideDock} onChange={setHideDock} label="Hide Apple Mail" />
        </div>
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px] text-ink">
          <span>Silence duplicate Mail notifications</span>
          <ToggleSwitch
            checked={silenceBanners}
            onChange={setSilenceBanners}
            label="Silence duplicate Mail notifications"
          />
        </div>
      </div>

      <SetupFooter
        onBack={onBack}
        onSaveReturn={() => onSaveReturn(currentConfig)}
        onContinue={() => onContinue(currentConfig)}
        continueLabel="Continue to Teams"
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
