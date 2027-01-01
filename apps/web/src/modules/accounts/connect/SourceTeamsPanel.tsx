import { useState } from "react";

import { CheckBox } from "../../../ui/controls/check-box.tsx";
import { OptionText } from "../../../ui/controls/option-text.tsx";
import { ToggleSwitch } from "../../../ui/controls/toggle-switch.tsx";
import { ChannelEmblem } from "../../../ui/icons/channel-emblem.tsx";
import { SetupFooter } from "../../../ui/setup-footer.tsx";
import type {
  AccountSummary,
  ChatChannel,
  TeamsSourceConfig,
} from "../../../workspace/workspaceTypes.ts";
import { ChatAccountsCard } from "./ChatAccountsCard.tsx";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { SourceSetupTitle } from "./SourceSetupTitle.tsx";
import { useChatAccountEdits } from "./useChatAccountEdits.ts";

interface SourceTeamsPanelProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly initialConfig: TeamsSourceConfig;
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
    id: "unread" as const,
    title: "Bring unread chats",
    desc: "Chats you have read start as settled, and unread ones as new",
  },
  {
    id: "zero" as const,
    title: "Start from zero",
    desc: "Only new chats and mentions come in as new",
  },
];

function FixtureChannelsCard(props: {
  readonly channels: TeamsSourceConfig["channels"];
  readonly onToggle: (key: keyof TeamsSourceConfig["channels"]) => void;
}) {
  return (
    <div className="mb-3.5 overflow-hidden rounded-[11px] bg-ink/4">
      {FIXTURE_TEAM_ITEMS.map((item) => (
        <div
          key={item.id}
          className="flex items-center justify-between border-b border-hairline px-4 py-2 text-[13px] last:border-b-0"
        >
          <span className="inline-flex items-center gap-2">
            {item.channelId !== undefined && <ChannelEmblem size="sm" />}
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
      <div className="flex items-center justify-between rounded-[11px] bg-ink/4 px-4 py-2.5 text-[13px] text-ink">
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
    <SourceSetupShell stepIndex={4}>
      <SourceSetupTitle source="teams">Configure Microsoft Teams</SourceSetupTitle>
      <p className="mb-3.5 text-[13.5px] leading-5 text-ink-secondary">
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
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Where to start</div>
      <div className="mb-3.5 grid grid-cols-2 gap-2">
        {START_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setStartMode(opt.id)}
            className={`cursor-pointer rounded-[10px] p-2.5 text-left transition-colors ${
              startMode === opt.id ? "bg-soft-strong" : "bg-ink/4 hover:bg-soft"
            }`}
          >
            <OptionText title={opt.title} description={opt.desc} isChosen={startMode === opt.id} />
          </button>
        ))}
      </div>
      {!isLive && <QuietTeamsCard checked={silenceBanners} onChange={setSilenceBanners} />}
      <SetupFooter
        onBack={onBack}
        onSaveReturn={() => save(onSaveReturn)}
        onContinue={() => save(onContinue)}
        continueLabel="Continue"
      />
    </SourceSetupShell>
  );
}
