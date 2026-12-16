import { useState } from "react";

import type { SlackSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceSlackPanelProps {
  readonly initialConfig: SlackSourceConfig;
  readonly onBack: () => void;
  readonly onSave: (config: SlackSourceConfig) => void;
}

const SLACK_CHANNELS = [
  { id: "dms" as const, label: "Direct messages and @mentions", hasEmblem: false },
  { id: "engineering" as const, label: "engineering", hasEmblem: true },
  { id: "design" as const, label: "design", hasEmblem: true },
  { id: "general" as const, label: "general", hasEmblem: true },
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
        Reuses your signed-in Slack desktop session on this Mac.
      </p>

      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Workspace</div>
      <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <div>
            <div className="font-medium text-ink">Slack desktop · Acme Studio</div>
            <div className="text-[12px] text-ink-muted">Session detected on this Mac</div>
          </div>
          {connected ? (
            <span className="text-[12px] font-semibold text-ok">Connected</span>
          ) : (
            <ActionButton tone="secondary" size="sm" onClick={() => setConnected(true)}>
              Connect
            </ActionButton>
          )}
        </div>
      </div>

      <div className={connected ? "" : "pointer-events-none opacity-50"}>
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
          Deliver to Unified Inbox
        </div>
        <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
          {SLACK_CHANNELS.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
            >
              <span className="inline-flex items-center gap-2">
                {item.hasEmblem && <ChannelEmblem channelId={item.id} size="sm" />}
                <span className={item.id === "general" ? "text-ink-muted" : "text-ink"}>
                  {item.label}
                </span>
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
        disabledLabel="Connect to save"
        isDisabled={!connected}
      />
    </SourceSetupShell>
  );
}
