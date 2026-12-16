import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useState } from "react";

import {
  isDesktopHost,
  openDesktopSystemSettings,
  relaunchDesktopApp,
} from "../lib/desktopHost.ts";
import type {
  AccountSummary,
  MailSourceConfig,
  SystemPermissionsState,
} from "../lib/workspaceTypes.ts";
import { SourceSetupShell } from "./SourceSetupShell.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { CheckBox } from "./ui/check-box.tsx";
import { SetupFooter } from "./ui/setup-footer.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface AccountEditState {
  readonly enabled: boolean;
  readonly label: string;
  readonly isPersonal: boolean;
}

interface SourceMailPanelProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly initialConfig: MailSourceConfig;
  readonly fromSettings: boolean;
  readonly onBack: () => void;
  readonly onUpdateAccount: (patch: {
    readonly accountId: string;
    readonly enabled?: boolean | undefined;
    readonly label?: string | undefined;
    readonly isPersonal?: boolean | undefined;
  }) => void;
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

function DynamicMailAccountsCard(props: {
  readonly mailAccounts: ReadonlyArray<AccountSummary>;
  readonly edits: Readonly<Record<string, AccountEditState>>;
  readonly fdaDenied: boolean;
  readonly onChangeEdit: (id: string, patch: Partial<AccountEditState>) => void;
}) {
  if (props.fdaDenied) {
    return (
      <div className="mb-4 rounded-[11px] border border-hairline-strong bg-surface-subtle p-4 text-[13px]">
        <div className="font-semibold text-ink">Full Disk Access is required</div>
        <p className="mt-1 text-[12px] text-ink-muted">
          Enable Airdust under Privacy &amp; Security → Full Disk Access to discover your Apple Mail
          accounts.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <ActionButton
            tone="secondary"
            size="sm"
            onClick={() => void openDesktopSystemSettings("full-disk-access")}
          >
            Open Full Disk Access
          </ActionButton>
          {isDesktopHost() && (
            <ActionButton tone="ghost" size="sm" onClick={() => void relaunchDesktopApp()}>
              Quit &amp; Reopen
            </ActionButton>
          )}
        </div>
      </div>
    );
  }
  if (props.mailAccounts.length === 0) {
    return (
      <div className="mb-4 rounded-[11px] border border-hairline-strong bg-surface-subtle px-4 py-3 text-[13px] text-ink-muted">
        No Apple Mail accounts found on this Mac yet. Open Apple Mail once to sync your accounts.
      </div>
    );
  }
  return (
    <div className="mb-4 max-h-[210px] overflow-y-auto rounded-[11px] border border-hairline-strong bg-surface-subtle">
      {props.mailAccounts.map((acc) => {
        const state = props.edits[acc.id] ?? {
          enabled: acc.enabled,
          label: acc.label || acc.address,
          isPersonal: acc.isPersonal,
        };
        return (
          <div
            key={acc.id}
            className="grid grid-cols-[1fr_120px_auto_auto] items-center gap-2.5 border-b border-hairline px-3.5 py-2 text-[13px] last:border-b-0"
          >
            <span className="truncate font-medium text-ink" title={acc.address}>
              {acc.address}
            </span>
            <input
              type="text"
              aria-label={`Label for ${acc.address}`}
              value={state.label}
              onChange={(e) => props.onChangeEdit(acc.id, { label: e.target.value })}
              className="w-full rounded-[5px] border border-hairline bg-[var(--sheet-canvas)] px-2 py-0.5 text-[12px] text-ink-secondary outline-none focus:border-hairline-strong focus-visible:outline-none"
            />
            <button
              type="button"
              onClick={() => props.onChangeEdit(acc.id, { isPersonal: !state.isPersonal })}
              className={`cursor-pointer rounded-[5px] border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                state.isPersonal
                  ? "border-accent bg-surface-selected text-ink"
                  : "border-hairline text-ink-muted hover:text-ink"
              }`}
            >
              {state.isPersonal ? "Personal" : "Work"}
            </button>
            <CheckBox
              checked={state.enabled}
              onChange={(enabled) => props.onChangeEdit(acc.id, { enabled })}
              label={acc.address}
            />
          </div>
        );
      })}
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

function MailStartModePicker(props: {
  readonly value: "zero" | "unread";
  readonly onChange: (next: "zero" | "unread") => void;
}) {
  return (
    <>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Inbox starting point</div>
      <RadioGroup
        aria-label="Inbox starting point"
        value={props.value}
        onValueChange={(next) => {
          if (next === "zero" || next === "unread") props.onChange(next);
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
    </>
  );
}

/** Apple Mail local setup panel listing every real local account dynamically. */
export function SourceMailPanel({
  daemonMode,
  permissions,
  accounts,
  initialConfig,
  fromSettings,
  onBack,
  onUpdateAccount,
  onSaveReturn,
  onContinue,
}: SourceMailPanelProps) {
  const mailAccounts = accounts.filter((a) => a.source === "mail");
  const fdaDenied = daemonMode === "live" && permissions.fullDiskAccess === "denied";
  const [edits, setEdits] = useState<Record<string, AccountEditState>>(() =>
    Object.fromEntries(
      mailAccounts.map((acc) => [
        acc.id,
        { enabled: acc.enabled, label: acc.label || acc.address, isPersonal: acc.isPersonal },
      ]),
    ),
  );
  const [startMode, setStartMode] = useState<"zero" | "unread">(initialConfig.startMode);
  const [hideDock, setHideDock] = useState(initialConfig.hideDock);
  const [silenceBanners, setSilenceBanners] = useState(initialConfig.silenceBanners);

  const updateEdit = (id: string, patch: Partial<AccountEditState>) => {
    setEdits((prev) => {
      const acc = mailAccounts.find((a) => a.id === id);
      const base = prev[id] ?? {
        enabled: acc?.enabled ?? true,
        label: acc?.label || acc?.address || "",
        isPersonal: acc?.isPersonal ?? false,
      };
      return { ...prev, [id]: { ...base, ...patch } };
    });
  };

  const commitChanges = (): MailSourceConfig => {
    for (const acc of mailAccounts) {
      const next = edits[acc.id];
      if (next === undefined) continue;
      if (
        next.enabled !== acc.enabled ||
        next.label !== (acc.label || acc.address) ||
        next.isPersonal !== acc.isPersonal
      ) {
        onUpdateAccount({
          accountId: acc.id,
          enabled: next.enabled,
          label: next.label.trim() || acc.address,
          isPersonal: next.isPersonal,
        });
      }
    }
    return { ...initialConfig, startMode, hideDock, silenceBanners };
  };

  return (
    <SourceSetupShell stepIndex={fromSettings ? undefined : 2}>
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
            ? `${String(mailAccounts.length)} local ${mailAccounts.length === 1 ? "account" : "accounts"} detected`
            : "Requires Full Disk Access on macOS"}
        </span>
      </div>
      <DynamicMailAccountsCard
        mailAccounts={mailAccounts}
        edits={edits}
        fdaDenied={fdaDenied}
        onChangeEdit={updateEdit}
      />
      <MailStartModePicker value={startMode} onChange={setStartMode} />
      {daemonMode !== "live" && (
        <QuietAppleMailCard
          hideDock={hideDock}
          silenceBanners={silenceBanners}
          onHideDock={setHideDock}
          onSilenceBanners={setSilenceBanners}
        />
      )}
      <SetupFooter
        onBack={onBack}
        onSaveReturn={() => onSaveReturn(commitChanges())}
        onContinue={() => onContinue(commitChanges())}
        continueLabel="Continue to Calendar"
        fromSettings={fromSettings}
      />
    </SourceSetupShell>
  );
}
