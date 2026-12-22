import { useState } from "react";

import type { AccountSummary, ChatChannel, TeamsSourceConfig } from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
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

function unlockButtonLabel(unlocking: boolean, unlocked: boolean): string {
  if (unlocking) return "Unlocking…";
  return unlocked ? "Sync now" : "Unlock & sync";
}

function emptyTeamsHint(hasAccount: boolean, unlocked: boolean): string {
  if (!hasAccount) return "Sign in to Microsoft Teams desktop on this Mac to connect it here.";
  if (unlocked) return "No active Teams channels found for this tenant.";
  return "Click Unlock & sync above to load your Microsoft Teams channels and direct messages.";
}

function TeamsChannelsCard(props: {
  readonly isLive: boolean;
  readonly teamsAccount: AccountSummary | undefined;
  readonly isUnlocked: boolean;
  readonly unlocking: boolean;
  readonly liveChannels: ReadonlyArray<ChatChannel>;
  readonly channels: TeamsSourceConfig["channels"];
  readonly onUnlock: () => void;
  readonly onToggle: (key: keyof TeamsSourceConfig["channels"]) => void;
}) {
  if (props.isLive) {
    return (
      <div className="mb-3.5 overflow-hidden rounded-[11px] border border-hairline-strong bg-surface-subtle">
        {props.teamsAccount !== undefined && (
          <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-ink">
                {props.teamsAccount.displayName}
              </div>
              <div className="text-[11.5px] text-ink-muted">
                {props.isUnlocked
                  ? "Session unlocked in memory. Tokens are never saved to disk."
                  : "Prompts macOS Keychain once for this session; tokens stay in memory only."}
              </div>
            </div>
            <ActionButton
              tone={props.isUnlocked ? "secondary" : "primary"}
              size="sm"
              disabled={props.unlocking}
              onClick={props.onUnlock}
            >
              {unlockButtonLabel(props.unlocking, props.isUnlocked)}
            </ActionButton>
          </div>
        )}
        {props.liveChannels.length === 0 ? (
          <div className="px-4 py-3 text-[13px] text-ink-muted">
            {emptyTeamsHint(props.teamsAccount !== undefined, props.isUnlocked)}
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
  onBack,
  onSaveReturn,
  onContinue,
}: SourceTeamsPanelProps) {
  const isLive = daemonMode === "live";
  const liveTeamsAccounts = accounts.filter((a) => a.source === "teams" && a.freshness === "live");
  const teamsAccount = liveTeamsAccounts[0] ?? accounts.find((a) => a.source === "teams");
  const isUnlocked = liveTeamsAccounts.length > 0;
  const liveTeamsChannels = syncedChannels.filter((c) => c.source === "teams");
  const [unlocking, setUnlocking] = useState(false);
  const [channels, setChannels] = useState(initialConfig.channels);
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);
  const currentConfig: TeamsSourceConfig = { channels, startMode, silenceBanners };
  const handleUnlock = () => {
    setUnlocking(true);
    void onUnlockSession().finally(() => setUnlocking(false));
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
          ? "Connects to your local Microsoft Teams session on this Mac without asking for your password."
          : "Reuses your signed-in Tidewell session on this Mac. Pick which channels reach your inbox."}
      </p>
      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="font-semibold text-ink-muted">
          {isLive ? "Local Teams session" : "Deliver to Unified Inbox"}
        </span>
        <span className={`font-semibold ${teamsAccount ? "text-ok" : "text-ink-muted"}`}>
          {isLive
            ? (teamsAccount?.displayName ?? "No local session detected")
            : "Tidewell connected"}
        </span>
      </div>
      <TeamsChannelsCard
        isLive={isLive}
        teamsAccount={teamsAccount}
        isUnlocked={isUnlocked}
        unlocking={unlocking}
        liveChannels={liveTeamsChannels}
        channels={channels}
        onUnlock={handleUnlock}
        onToggle={(key) => setChannels((prev) => ({ ...prev, [key]: !prev[key] }))}
      />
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
        onSaveReturn={() => onSaveReturn(currentConfig)}
        onContinue={() => onContinue(currentConfig)}
        continueLabel="Continue"
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
