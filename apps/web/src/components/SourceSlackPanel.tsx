import { useState } from "react";

import type { SlackSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceSlackPanelProps {
  readonly initialConfig: SlackSourceConfig;
  readonly onBack: () => void;
  readonly onSave: (config: SlackSourceConfig) => void;
}

const SLACK_CHANNELS = [
  { id: "dms" as const, label: "Direct messages and @mentions" },
  { id: "engineering" as const, label: "#engineering" },
  { id: "design" as const, label: "#design" },
  { id: "general" as const, label: "#general" },
];

const START_OPTIONS = [
  { id: "zero" as const, title: "Start from zero", desc: "Only new messages land in Inbox" },
  { id: "unread" as const, title: "Bring unread", desc: "Include active unread threads" },
];

export function SourceSlackPanel({ initialConfig, onBack, onSave }: SourceSlackPanelProps) {
  const [connected, setConnected] = useState(initialConfig.connected);
  const [channels, setChannels] = useState(initialConfig.channels);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);

  const toggle = (key: keyof typeof channels) => {
    setChannels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <SourceSetupShell>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Slack
      </h1>
      <p className="mt-1.5 mb-4 text-[13.5px] leading-5 text-ink-secondary">
        Connect a Slack workspace, pick which channels reach your inbox, and silence duplicate
        alerts.
      </p>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Workspace</div>
      <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <span className="font-medium text-ink">Slack desktop workspace</span>
          {connected ? (
            <span className="text-[12px] font-semibold text-ok">Connected · Acme Studio</span>
          ) : (
            <button
              type="button"
              onClick={() => setConnected(true)}
              className="h-7 cursor-pointer rounded-[7px] border border-accent/35 bg-[var(--sheet-canvas)] px-3 text-[12px] font-semibold text-accent-deep"
            >
              Sign in to workspace
            </button>
          )}
        </div>
      </div>

      <div className={connected ? "" : "pointer-events-none opacity-45"}>
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
          Deliver to Unified Inbox
        </div>
        <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
          {SLACK_CHANNELS.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
            >
              <span className={item.id === "general" ? "text-ink-muted" : "text-ink"}>
                {item.label}
              </span>
              <CheckBox
                checked={channels[item.id]}
                onChange={() => toggle(item.id)}
                label={item.label}
                disabled={!connected}
              />
            </div>
          ))}
        </div>
        <div className="mb-3.5 grid grid-cols-2 gap-2">
          {START_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={!connected}
              onClick={() => setStartMode(opt.id)}
              className={`cursor-pointer rounded-[10px] border-[1.5px] p-2.5 text-left ${
                startMode === opt.id
                  ? "border-accent bg-accent-soft/50"
                  : "border-hairline-strong bg-[var(--sheet-canvas)]"
              }`}
            >
              <div className="text-[13px] font-semibold text-ink">{opt.title}</div>
              <div className="mt-0.5 text-[11.5px] text-ink-muted">{opt.desc}</div>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between rounded-[11px] border border-hairline-strong bg-surface-subtle px-4 py-2 text-[13px] text-ink">
          <span>Silence duplicate Slack notifications</span>
          <ToggleSwitch
            checked={silenceBanners}
            onChange={setSilenceBanners}
            label="Silence duplicate Slack notifications"
            disabled={!connected}
          />
        </div>
      </div>

      <SetupFooter
        onBack={onBack}
        onSkip={onBack}
        onSaveReturn={() => onSave({ connected, channels, startMode, silenceBanners })}
        disabledLabel="Connect workspace to save"
        isDisabled={!connected}
      />
    </SourceSetupShell>
  );
}
