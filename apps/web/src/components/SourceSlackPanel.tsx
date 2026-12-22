import { useState } from "react";

import type { AccountSummary, ChatChannel, SlackSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceSlackPanelProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly initialConfig: SlackSourceConfig;
  readonly onUnlockSession: () => Promise<boolean>;
  readonly onBack: () => void;
  readonly onSave: (config: SlackSourceConfig) => void;
}

const FIXTURE_SLACK_CHANNELS = [
  { id: "dms" as const, label: "Direct messages and @mentions", hasEmblem: false },
  { id: "engineering" as const, label: "engineering", hasEmblem: true },
  { id: "design" as const, label: "design", hasEmblem: true },
  { id: "general" as const, label: "general", hasEmblem: true },
];

const START_OPTIONS = [
  { id: "zero" as const, title: "Start from zero", desc: "Only new messages land in Inbox" },
  { id: "unread" as const, title: "Bring unread", desc: "Include active unread threads" },
];

function slackUnlockLabel(unlocking: boolean, unlocked: boolean): string {
  if (unlocking) return "Unlocking…";
  return unlocked ? "Sync now" : "Unlock & sync";
}

function SlackStatusBadge(props: {
  readonly isLive: boolean;
  readonly connected: boolean;
  readonly unlocked: boolean;
  readonly unlocking: boolean;
  readonly onConnect: () => void;
  readonly onUnlock: () => void;
}) {
  if (props.isLive) {
    if (!props.connected) {
      return <span className="text-[12px] text-ink-muted">Not found</span>;
    }
    return (
      <ActionButton
        tone={props.unlocked ? "secondary" : "primary"}
        size="sm"
        disabled={props.unlocking}
        onClick={props.onUnlock}
      >
        {slackUnlockLabel(props.unlocking, props.unlocked)}
      </ActionButton>
    );
  }
  if (props.connected) {
    return <span className="text-[12px] font-semibold text-ok">Connected</span>;
  }
  return (
    <ActionButton tone="secondary" size="sm" onClick={props.onConnect}>
      Connect
    </ActionButton>
  );
}

function SlackWorkspaceCard(props: {
  readonly isLive: boolean;
  readonly connected: boolean;
  readonly unlocked: boolean;
  readonly unlocking: boolean;
  readonly displayName: string | undefined;
  readonly onConnect: () => void;
  readonly onUnlock: () => void;
}) {
  return (
    <>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Workspace</div>
      <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        <div className="flex items-center justify-between px-4 py-2.5 text-[13.5px]">
          <div>
            <div className="font-medium text-ink">
              {props.isLive
                ? (props.displayName ?? "Slack desktop")
                : "Slack desktop · Acme Studio"}
            </div>
            <div className="text-[12px] text-ink-muted">
              {props.connected
                ? "Session detected on this Mac"
                : "Sign in to Slack desktop on this Mac to connect"}
            </div>
          </div>
          <SlackStatusBadge
            isLive={props.isLive}
            connected={props.connected}
            unlocked={props.unlocked}
            unlocking={props.unlocking}
            onConnect={props.onConnect}
            onUnlock={props.onUnlock}
          />
        </div>
      </div>
    </>
  );
}

function SlackChannelsCard(props: {
  readonly isLive: boolean;
  readonly connected: boolean;
  readonly unlocked: boolean;
  readonly liveChannels: ReadonlyArray<ChatChannel>;
  readonly channels: SlackSourceConfig["channels"];
  readonly onToggle: (key: keyof SlackSourceConfig["channels"]) => void;
}) {
  if (props.isLive) {
    return (
      <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {props.liveChannels.length === 0 ? (
          <div className="px-4 py-3 text-[13px] text-ink-muted">
            {props.unlocked
              ? "No active Slack channels found for this workspace."
              : "Click Unlock & sync above to prompt macOS Keychain once and load your Slack channels."}
          </div>
        ) : (
          props.liveChannels.slice(0, 8).map((ch) => (
            <div
              key={ch.id}
              className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
            >
              <span className="inline-flex items-center gap-2 text-ink">
                <ChannelEmblem channelId={ch.id} size="sm" />
                <span>{ch.name}</span>
              </span>
              <span className="text-[12px] text-ink-muted">Synced</span>
            </div>
          ))
        )}
      </div>
    );
  }
  return (
    <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {FIXTURE_SLACK_CHANNELS.map((item) => (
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
            checked={props.channels[item.id]}
            onChange={() => props.onToggle(item.id)}
            label={item.label}
            disabled={!props.connected}
          />
        </div>
      ))}
    </div>
  );
}

/** Slack setup panel reflecting real local Slack desktop detection in live mode. */
export function SourceSlackPanel({
  daemonMode,
  accounts,
  channels: syncedChannels,
  initialConfig,
  onUnlockSession,
  onBack,
  onSave,
}: SourceSlackPanelProps) {
  const isLive = daemonMode === "live";
  const liveSlackAccounts = accounts.filter((a) => a.source === "slack" && a.freshness === "live");
  const slackAccount = liveSlackAccounts[0] ?? accounts.find((a) => a.source === "slack");
  const unlocked = liveSlackAccounts.length > 0;
  const liveSlackChannels = syncedChannels.filter((c) => c.source === "slack");
  const [fixtureConnected, setFixtureConnected] = useState(initialConfig.connected);
  const [unlocking, setUnlocking] = useState(false);
  const connected = isLive ? slackAccount !== undefined : fixtureConnected;
  const [channels, setChannels] = useState(initialConfig.channels);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);
  const handleUnlock = () => {
    setUnlocking(true);
    void onUnlockSession().finally(() => setUnlocking(false));
  };

  return (
    <SourceSetupShell onClose={onBack}>
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Slack
      </h1>
      <p className="mt-1.5 mb-4 text-[13.5px] leading-5 text-ink-secondary">
        Reuses your signed-in Slack desktop session on this Mac.
      </p>
      <SlackWorkspaceCard
        isLive={isLive}
        connected={connected}
        unlocked={unlocked}
        unlocking={unlocking}
        displayName={slackAccount?.displayName}
        onConnect={() => setFixtureConnected(true)}
        onUnlock={handleUnlock}
      />
      <div className={connected ? "" : "pointer-events-none opacity-50"}>
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">
          Deliver to Unified Inbox
        </div>
        <SlackChannelsCard
          isLive={isLive}
          connected={connected}
          unlocked={unlocked}
          liveChannels={liveSlackChannels}
          channels={channels}
          onToggle={(key) => setChannels((prev) => ({ ...prev, [key]: !prev[key] }))}
        />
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
        {!isLive && (
          <div className="flex items-center justify-between rounded-[11px] border border-hairline-strong bg-surface-subtle px-4 py-2 text-[13px] text-ink">
            <span>Silence duplicate Slack notifications</span>
            <ToggleSwitch
              checked={silenceBanners}
              onChange={setSilenceBanners}
              label="Silence duplicate Slack notifications"
              disabled={!connected}
            />
          </div>
        )}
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
