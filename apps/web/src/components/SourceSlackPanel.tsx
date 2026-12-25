import { useState } from "react";

import { useChatAccountEdits } from "../lib/useChatAccountEdits.ts";
import type { AccountSummary, ChatChannel, SlackSourceConfig } from "../lib/workspaceTypes.ts";
import { ChatAccountsCard } from "./ChatAccountsCard.tsx";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { SourceSetupTitle } from "./SourceSetupTitle.tsx";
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
  readonly onUpdateAccount: (patch: {
    readonly accountId: string;
    readonly enabled: boolean;
  }) => void;
  readonly fromSettings: boolean;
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

function FixtureWorkspaceCard(props: {
  readonly connected: boolean;
  readonly onConnect: () => void;
}) {
  return (
    <div className="mb-3.5 flex items-center justify-between rounded-[11px] border border-hairline-strong bg-surface-subtle px-4 py-2.5 text-[13.5px]">
      <div className="font-medium text-ink">Slack desktop · Acme Studio</div>
      {props.connected ? (
        <span className="text-[12px] font-semibold text-ok">Connected</span>
      ) : (
        <ActionButton tone="secondary" size="sm" onClick={props.onConnect}>
          Connect
        </ActionButton>
      )}
    </div>
  );
}

function FixtureChannelsCard(props: {
  readonly connected: boolean;
  readonly channels: SlackSourceConfig["channels"];
  readonly onToggle: (key: keyof SlackSourceConfig["channels"]) => void;
}) {
  return (
    <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {FIXTURE_SLACK_CHANNELS.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
        >
          <span className="inline-flex items-center gap-2">
            {item.hasEmblem && <ChannelEmblem size="sm" />}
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
  fromSettings,
  onUnlockSession,
  onUpdateAccount,
  onBack,
  onSave,
}: SourceSlackPanelProps) {
  const isLive = daemonMode === "live";
  const chatAccounts = useChatAccountEdits("slack", accounts, onUpdateAccount);
  const [fixtureConnected, setFixtureConnected] = useState(initialConfig.connected);
  const connected = isLive ? chatAccounts.accounts.length > 0 : fixtureConnected;
  const [channels, setChannels] = useState(initialConfig.channels);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 1} onClose={onBack}>
      <SourceSetupTitle source="slack">Configure Slack</SourceSetupTitle>
      <p className="mb-4 text-[13.5px] leading-5 text-ink-secondary">
        Uses the Slack sign-in on this Mac. No password needed.
      </p>
      {isLive ? (
        <ChatAccountsCard
          appName="Slack"
          {...chatAccounts}
          channels={syncedChannels}
          onConnect={onUnlockSession}
        />
      ) : (
        <FixtureWorkspaceCard connected={connected} onConnect={() => setFixtureConnected(true)} />
      )}
      <div className={connected ? "" : "pointer-events-none opacity-50"}>
        {!isLive && (
          <FixtureChannelsCard
            connected={connected}
            channels={channels}
            onToggle={(key) => setChannels((prev) => ({ ...prev, [key]: !prev[key] }))}
          />
        )}
        <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Inbox starting point</div>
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
        onSaveReturn={() => {
          chatAccounts.saveAccounts();
          onSave({ connected, channels, startMode, silenceBanners });
        }}
        disabledLabel="Connect to save"
        isDisabled={!connected}
      />
    </SourceSetupShell>
  );
}
