import { useState } from "react";

import { useChatAccountEdits } from "../lib/useChatAccountEdits.ts";
import type { AccountSummary, ChatChannel, TeamsSourceConfig } from "../lib/workspaceTypes.ts";
import { ChatAccountsCard } from "./ChatAccountsCard.tsx";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ChannelEmblem } from "./ui/channel-emblem.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SourceTeamsPanelProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly initialConfig: TeamsSourceConfig;
  readonly fromSettings: boolean;
  readonly onUnlockSession: () => Promise<boolean>;
  readonly onUpdateAccount: (patch: {
    readonly accountId: string;
    readonly enabled: boolean;
  }) => void;
  readonly onBack: () => void;
  readonly onSaveReturn: (config: TeamsSourceConfig) => void;
  readonly onContinue: (config: TeamsSourceConfig) => void;
}

const FIXTURE_TEAM_ITEMS = [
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

function FixtureChannelsCard(props: {
  readonly channels: TeamsSourceConfig["channels"];
  readonly onToggle: (key: keyof TeamsSourceConfig["channels"]) => void;
}) {
  return (
    <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {FIXTURE_TEAM_ITEMS.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
        >
          <span className="inline-flex items-center gap-2">
            {item.channelId !== undefined && <ChannelEmblem channelId={item.channelId} size="sm" />}
            <span className={item.bold ? "font-medium text-ink" : "text-ink"}>{item.label}</span>
          </span>
          <CheckBox
            checked={props.channels[item.id]}
            onChange={() => props.onToggle(item.id)}
            label={item.label}
          />
        </div>
      ))}
    </div>
  );
}

function QuietTeamsCard(props: {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
}) {
  return (
    <>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Quiet Microsoft Teams</div>
      <div className="flex items-center justify-between rounded-[11px] border border-hairline-strong bg-surface-subtle px-4 py-2.5 text-[13px] text-ink">
        <span>Silence duplicate Teams notifications</span>
        <ToggleSwitch
          checked={props.checked}
          onChange={props.onChange}
          label="Silence duplicate Teams notifications"
        />
      </div>
    </>
  );
}

/** Microsoft Teams setup panel reflecting live local desktop session detection. */
export function SourceTeamsPanel({
  daemonMode,
  accounts,
  channels: syncedChannels,
  initialConfig,
  fromSettings,
  onUnlockSession,
  onUpdateAccount,
  onBack,
  onSaveReturn,
  onContinue,
}: SourceTeamsPanelProps) {
  const isLive = daemonMode === "live";
  const chatAccounts = useChatAccountEdits("teams", accounts, onUpdateAccount);
  const [channels, setChannels] = useState(initialConfig.channels);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);
  const currentConfig: TeamsSourceConfig = { channels, startMode, silenceBanners };
  const save = (proceed: (config: TeamsSourceConfig) => void) => {
    chatAccounts.saveAccounts();
    proceed(currentConfig);
  };

  return (
    <SourceSetupShell
      stepIndex={fromSettings ? undefined : 4}
      onClose={fromSettings ? onBack : undefined}
    >
      <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.025em] text-ink">
        Configure Microsoft Teams
      </h1>
      <p className="mt-1.5 mb-3.5 text-[13.5px] leading-5 text-ink-secondary">
        {isLive
          ? "Uses the Microsoft Teams sign-in on this Mac. No password needed."
          : "Reuses your signed-in Tidewell session on this Mac. Pick which channels reach your inbox."}
      </p>
      {isLive ? (
        <ChatAccountsCard
          appName="Microsoft Teams"
          {...chatAccounts}
          channels={syncedChannels}
          onConnect={onUnlockSession}
        />
      ) : (
        <FixtureChannelsCard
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
      {!isLive && <QuietTeamsCard checked={silenceBanners} onChange={setSilenceBanners} />}
      <SetupFooter
        onBack={onBack}
        onSaveReturn={() => save(onSaveReturn)}
        onContinue={() => save(onContinue)}
        continueLabel="Continue"
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
