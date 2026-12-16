import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useState } from "react";

import type { AccountSummary, MailSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceMailPanelProps {
  readonly accounts: ReadonlyArray<AccountSummary>;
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
    desc: "Only new mail lands in Inbox; older indexed messages stay searchable locally.",
  },
  {
    id: "unread" as const,
    title: "Bring unread mail",
    desc: "Show your current unread messages right away.",
  },
];

function MailAccountsCard(props: {
  readonly workAddress: string;
  readonly personalAddress: string;
  readonly workEnabled: boolean;
  readonly personalEnabled: boolean;
  readonly workLabel: string;
  readonly personalLabel: string;
  readonly onWorkEnabled: (v: boolean) => void;
  readonly onPersonalEnabled: (v: boolean) => void;
  readonly onWorkLabel: (v: string) => void;
  readonly onPersonalLabel: (v: string) => void;
}) {
  return (
    <div className="mb-4 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      <div className="grid grid-cols-[1fr_112px_auto] items-center gap-3 border-b border-hairline px-4 py-2.5 text-[13.5px]">
        <span className="truncate font-medium text-ink">{props.workAddress}</span>
        <input
          type="text"
          aria-label="Work mail label"
          value={props.workLabel}
          onChange={(e) => props.onWorkLabel(e.target.value)}
          className="w-full rounded-[5px] border border-hairline bg-[var(--sheet-canvas)] px-2 py-0.5 text-[12px] text-ink-secondary outline-none focus:border-hairline-strong focus-visible:outline-none"
        />
        <CheckBox
          checked={props.workEnabled}
          onChange={props.onWorkEnabled}
          label={props.workAddress}
        />
      </div>
      <div className="grid grid-cols-[1fr_112px_auto] items-center gap-3 px-4 py-2.5 text-[13.5px]">
        <span className="truncate font-medium text-ink">{props.personalAddress}</span>
        <input
          type="text"
          aria-label="Personal mail label"
          value={props.personalLabel}
          onChange={(e) => props.onPersonalLabel(e.target.value)}
          className="w-full rounded-[5px] border border-hairline bg-[var(--sheet-canvas)] px-2 py-0.5 text-[12px] text-ink-secondary outline-none focus:border-hairline-strong focus-visible:outline-none"
        />
        <CheckBox
          checked={props.personalEnabled}
          onChange={props.onPersonalEnabled}
          label={props.personalAddress}
        />
      </div>
    </div>
  );
}

function QuietAppleMailCard(props: {
  readonly hideDock: boolean;
  readonly silenceBanners: boolean;
  readonly onHideDock: (v: boolean) => void;
  readonly onSilenceBanners: (v: boolean) => void;
}) {
  return (
    <>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Quiet Apple Mail</div>
      <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between border-b border-hairline px-4 py-2.5 text-[13.5px] text-ink">
          <span>Hide Apple Mail from Dock while syncing</span>
          <ToggleSwitch
            checked={props.hideDock}
            onChange={props.onHideDock}
            label="Hide Apple Mail"
          />
        </div>
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px] text-ink">
          <span>Silence duplicate Mail notifications</span>
          <ToggleSwitch
            checked={props.silenceBanners}
            onChange={props.onSilenceBanners}
            label="Silence duplicate Mail notifications"
          />
        </div>
      </div>
    </>
  );
}

/** Apple Mail local setup panel (`00b`) with aligned account label inputs and top-aligned options. */
export function SourceMailPanel({
  accounts,
  initialConfig,
  fromSettings,
  onBack,
  onSaveReturn,
  onContinue,
}: SourceMailPanelProps) {
  const mailAccounts = accounts.filter((a) => a.source === "mail");
  const workAddress = mailAccounts.find((a) => !a.isPersonal)?.address ?? "Work account";
  const personalAddress = mailAccounts.find((a) => a.isPersonal)?.address ?? "Personal account";

  const [workEnabled, setWorkEnabled] = useState(initialConfig.workEnabled);
  const [personalEnabled, setPersonalEnabled] = useState(initialConfig.personalEnabled);
  const [workLabel, setWorkLabel] = useState(initialConfig.workLabel);
  const [personalLabel, setPersonalLabel] = useState(initialConfig.personalLabel);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [hideDock, setHideDock] = useState(initialConfig.hideDock);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);
  const currentConfig: MailSourceConfig = {
    workEnabled,
    personalEnabled,
    workLabel,
    personalLabel,
    startMode,
    hideDock,
    silenceBanners,
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 1}>
      <h1 className="text-[24px] leading-[30px] font-[650] tracking-[-0.025em] text-ink">
        Configure Apple Mail
      </h1>
      <p className="mt-1.5 mb-5 text-[13.5px] leading-5 text-ink-secondary">
        Reads your local Mail store directly. No sign-in required; nothing is moved or uploaded.
      </p>
      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">Accounts &amp; labels</span>
        <span className="text-ink-muted">
          {mailAccounts.length > 0
            ? `${String(mailAccounts.length)} local accounts detected`
            : "Requires Full Disk Access on macOS"}
        </span>
      </div>
      <MailAccountsCard
        workAddress={workAddress}
        personalAddress={personalAddress}
        workEnabled={workEnabled}
        personalEnabled={personalEnabled}
        workLabel={workLabel}
        personalLabel={personalLabel}
        onWorkEnabled={setWorkEnabled}
        onPersonalEnabled={setPersonalEnabled}
        onWorkLabel={setWorkLabel}
        onPersonalLabel={setPersonalLabel}
      />
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Inbox starting point</div>
      <RadioGroup
        aria-label="Inbox starting point"
        value={startMode}
        onValueChange={(next) => {
          if (next === "zero" || next === "unread") setStartMode(next);
        }}
        className="mb-4 grid grid-cols-2 gap-2"
      >
        {START_OPTIONS.map((opt) => (
          <Radio
            key={opt.id}
            value={opt.id}
            className="flex cursor-pointer flex-col items-start justify-start rounded-[10px] border-[1.5px] border-hairline-strong bg-[var(--sheet-canvas)] p-3 text-left transition-colors data-[checked]:border-accent data-[checked]:bg-surface-selected"
          >
            <div className="text-[13.5px] font-semibold text-ink">{opt.title}</div>
            <div className="mt-1 text-[12px] leading-[17px] text-ink-muted">{opt.desc}</div>
          </Radio>
        ))}
      </RadioGroup>
      <QuietAppleMailCard
        hideDock={hideDock}
        silenceBanners={silenceBanners}
        onHideDock={setHideDock}
        onSilenceBanners={setSilenceBanners}
      />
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
