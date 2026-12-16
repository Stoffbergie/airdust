import { useState } from "react";

import type { TeamsSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceTeamsPanelProps {
  readonly initialConfig: TeamsSourceConfig;
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onSaveReturn: (config: TeamsSourceConfig) => void;
  readonly onContinue: (config: TeamsSourceConfig) => void;
}

const TEAM_ITEMS = [
  { id: "dms" as const, label: "Direct messages and @mentions", channelId: undefined, bold: true },
  { id: "launch" as const, label: "product-launch", channelId: "product-launch", bold: false },
  { id: "arch" as const, label: "architecture", channelId: "architecture", bold: false },
  { id: "crit" as const, label: "design-crit", channelId: "design-crit", bold: false },
  { id: "ops" as const, label: "release-ops", channelId: "release-ops", bold: false },
];

const START_OPTIONS = [
  {
    id: "zero" as const,
    title: "Start from zero",
    desc: "Only new chats and mentions land in Inbox",
  },
  {
    id: "unread" as const,
    title: "Bring unread chats",
    desc: "Include active unread threads right away",
  },
];

export function SourceTeamsPanel({
  initialConfig,
  fromSettings,
  onBack,
  onSaveReturn,
  onContinue,
}: SourceTeamsPanelProps) {
  const [channels, setChannels] = useState(initialConfig.channels);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);
  const currentConfig: TeamsSourceConfig = { channels, startMode, silenceBanners };

  const toggle = (key: keyof typeof channels) => {
    setChannels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 2}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Microsoft Teams
      </h1>
      <p className="mt-1.5 mb-3.5 text-[13.5px] leading-5 text-ink-secondary">
        Reuses your signed-in Tidewell session on this Mac. Pick which channels reach your inbox.
      </p>

      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">Deliver to Unified Inbox</span>
        <span className="font-semibold text-ok">Tidewell connected</span>
      </div>
      <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {TEAM_ITEMS.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
          >
            <span className="inline-flex items-center gap-2">
              {item.channelId !== undefined && (
                <ChannelEmblem channelId={item.channelId} size="sm" />
              )}
              <span className={item.bold ? "font-medium text-ink" : "text-ink"}>{item.label}</span>
            </span>
            <CheckBox
              checked={channels[item.id]}
              onChange={() => toggle(item.id)}
              label={item.label}
            />
          </div>
        ))}
      </div>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Inbox starting point</div>
      <div className="mb-3.5 grid grid-cols-2 gap-2">
        {START_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setStartMode(opt.id)}
            className={`cursor-pointer rounded-[10px] border-[1.5px] p-2.5 text-left transition-colors ${
              startMode === opt.id
                ? "border-accent bg-surface-selected"
                : "border-hairline-strong bg-[var(--sheet-canvas)]"
            }`}
          >
            <div className="text-[13px] font-semibold text-ink">{opt.title}</div>
            <div className="mt-0.5 text-[11.5px] text-ink-muted">{opt.desc}</div>
          </button>
        ))}
      </div>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Quiet Microsoft Teams</div>
      <div className="overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13px] text-ink">
          <span>Silence duplicate Teams notifications</span>
          <ToggleSwitch
            checked={silenceBanners}
            onChange={setSilenceBanners}
            label="Silence duplicate Teams notifications"
          />
        </div>
      </div>

      <SetupFooter
        onBack={onBack}
        onSaveReturn={() => onSaveReturn(currentConfig)}
        onContinue={() => onContinue(currentConfig)}
        continueLabel="Continue to Calendar"
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
