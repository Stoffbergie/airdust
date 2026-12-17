import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { toast } from "@ui-sdk/react/toast";
import { X } from "lucide-react";
import { useState } from "react";

import { checkDesktopForUpdates, openExternalLink } from "../lib/desktopHost.ts";
import type {
  AppIconTheme,
  SourceSetupId,
  SourceStatusSummary,
  ThemeId,
} from "../lib/workspaceTypes.ts";
import { SettingsSafetySection } from "./SettingsSafetySection.tsx";
import { AppIconTile } from "./ui/app-icon-tile.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SettingsModalProps {
  readonly theme: ThemeId;
  readonly appIcon: AppIconTheme;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly daemonVersion: string;
  readonly daemonMode: "live" | "local-fixtures";
  readonly allowSend: boolean;
  readonly allowWriteback: boolean;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly notesCount: number;
  readonly remindersCount: number;
  readonly stagedOutboxCount: number;
  readonly onChangeTheme: (theme: ThemeId) => void;
  readonly onChangeAppIcon: (icon: AppIconTheme) => void;
  readonly onChangeUnloadOnClose: (next: boolean) => void;
  readonly onChangeLaunchAtLogin: (next: boolean) => void;
  readonly onChangeSafetyMode: (patch: {
    readonly allowSend?: boolean | undefined;
    readonly allowWriteback?: boolean | undefined;
  }) => Promise<boolean>;
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onClose: () => void;
}

const THEME_OPTIONS: ReadonlyArray<{ readonly id: ThemeId; readonly label: string }> = [
  { id: "system", label: "Match system" },
  { id: "daylight", label: "Daylight" },
  { id: "cold-carbon", label: "Cold carbon" },
];

const ICON_OPTIONS: ReadonlyArray<{ readonly id: AppIconTheme; readonly label: string }> = [
  { id: "cobalt", label: "Cobalt" },
  { id: "carbon", label: "Carbon" },
  { id: "stone", label: "Warm stone" },
];

function ThemePreviewSwatch({ id }: { readonly id: ThemeId }) {
  if (id === "system") {
    return (
      <span className="grid h-[44px] grid-cols-2 overflow-hidden rounded-[6px] border border-hairline-strong">
        <span data-theme="daylight" className="grid grid-cols-[16px_1fr] bg-[var(--sidebar-bg)]">
          <span className="border-r border-[var(--hairline)] bg-[var(--sidebar-bg)]" />
          <span className="bg-[var(--sheet-canvas)]" />
        </span>
        <span
          data-theme="cold-carbon"
          className="grid grid-cols-[16px_1fr] border-l border-hairline-strong bg-[var(--sidebar-bg)]"
        >
          <span className="border-r border-[var(--hairline)] bg-[var(--sidebar-bg)]" />
          <span className="bg-[var(--sheet-canvas)]" />
        </span>
      </span>
    );
  }
  return (
    <span
      data-theme={id}
      className="grid h-[44px] grid-cols-[22px_34px_1fr] overflow-hidden rounded-[6px] border border-hairline-strong bg-[var(--sheet-canvas)]"
    >
      <span className="border-r border-[var(--hairline)] bg-[var(--sidebar-bg)]" />
      <span className="border-r border-[var(--hairline)] bg-[var(--sheet-list)]" />
      <span className="bg-[var(--sheet-canvas)]" />
    </span>
  );
}

function SettingsSourcesSection(props: {
  readonly sources: SettingsModalProps["sources"];
  readonly onOpenSourceSetup: SettingsModalProps["onOpenSourceSetup"];
}) {
  return (
    <>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">Sources</div>
      <div className="mb-4 border-t border-hairline">
        {props.sources.map((src) => (
          <div
            key={src.id}
            className="flex w-full items-center justify-between gap-3 border-b border-hairline px-1 py-2 text-left last:border-b-0"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <SourceBrandIcon kind={src.id} size={24} />
              <div className="min-w-0">
                <span
                  className={`text-[13.5px] font-medium ${
                    src.configured ? "text-ink" : "text-ink-secondary"
                  }`}
                >
                  {src.name}
                </span>
                <span className="ml-2 text-[12px] text-ink-muted">{src.summary}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => props.onOpenSourceSetup(src.id)}
              className="shrink-0 cursor-pointer rounded-[6px] px-2 py-1 text-[12.5px] font-semibold text-ink transition-colors hover:bg-surface-hover"
            >
              {src.configured ? "Configure…" : "Set up…"}
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

function SettingsBehaviorSection(props: {
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly onChangeUnloadOnClose: (v: boolean) => void;
  readonly onChangeLaunchAtLogin: (v: boolean) => void;
}) {
  return (
    <>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-muted">App behavior</div>
      <div className="border-t border-hairline">
        <div className="flex items-center justify-between gap-4 border-b border-hairline py-2.5">
          <div>
            <div className="text-[13.5px] font-medium text-ink">
              Unload interface when window closes
            </div>
            <div className="text-[12px] text-ink-muted">
              Keeps memory near zero while local search and agents stay ready
            </div>
          </div>
          <ToggleSwitch
            checked={props.unloadOnClose}
            onChange={props.onChangeUnloadOnClose}
            label="Unload interface when window closes"
          />
        </div>
        <div className="flex items-center justify-between gap-4 py-2.5">
          <span className="text-[13.5px] font-medium text-ink">Launch at login</span>
          <ToggleSwitch
            checked={props.launchAtLogin}
            onChange={props.onChangeLaunchAtLogin}
            label="Launch at login"
          />
        </div>
      </div>
    </>
  );
}

async function runUpdateCheckToast(daemonVersion: string): Promise<void> {
  const result = await checkDesktopForUpdates(daemonVersion);
  if (result.status === "update_available" && result.latestVersion !== undefined) {
    const url = result.releaseUrl;
    toast(`Airdust ${result.latestVersion} is available`, {
      description: "Run brew upgrade --cask airdust",
      ...(url !== undefined
        ? { action: { label: "Release", onAction: () => openExternalLink(url) } }
        : {}),
    });
    return;
  }
  if (result.status === "up_to_date") {
    toast(`Airdust ${result.currentVersion} is up to date`);
    return;
  }
  toast("Could not check for updates right now");
}

function SettingsFooter(props: {
  readonly daemonVersion: string;
  readonly checkingUpdates: boolean;
  readonly onOpenSourceSetup: (src: SourceSetupId) => void;
  readonly onCheckUpdates: () => void;
}) {
  return (
    <footer className="flex h-11 shrink-0 items-center justify-between border-t border-hairline bg-surface-subtle px-5 text-[12px] text-ink-muted">
      <span>Airdust {props.daemonVersion}</span>
      <div className="inline-flex items-center gap-4">
        <button
          type="button"
          onClick={() => props.onOpenSourceSetup("permissions")}
          className="cursor-pointer font-medium text-ink-secondary hover:text-ink"
        >
          Permissions…
        </button>
        <button
          type="button"
          onClick={() => props.onOpenSourceSetup("choose")}
          className="cursor-pointer font-medium text-ink-secondary hover:text-ink"
        >
          Set up sources…
        </button>
        <button
          type="button"
          disabled={props.checkingUpdates}
          onClick={props.onCheckUpdates}
          className="cursor-pointer font-medium text-ink-secondary hover:text-ink disabled:opacity-50"
        >
          {props.checkingUpdates ? "Checking…" : "Check for updates"}
        </button>
      </div>
    </footer>
  );
}

/** Settings overlay matching Doop `14` (`600px`, 3 appearance tiles, clean Sources & Behavior). */
export function SettingsModal(props: SettingsModalProps) {
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const handleCheckUpdates = () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    void runUpdateCheckToast(props.daemonVersion).finally(() => setCheckingUpdates(false));
  };
  return (
    <OverlayShell onClose={props.onClose} title="Settings" widthClass="w-[600px]">
      <header className="flex h-[50px] shrink-0 items-center justify-between border-b border-hairline pr-3.5 pl-5">
        <span className="text-[14.5px] font-semibold text-ink">Settings</span>
        <button
          type="button"
          onClick={props.onClose}
          aria-label="Close settings"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--toolbar-icon)] transition-colors hover:bg-surface-selected hover:text-ink"
        >
          <X size={15} strokeWidth={2} />
        </button>
      </header>

      <div className="flex flex-1 flex-col overflow-y-auto px-5 pt-4 pb-3">
        <div className="mb-2 text-[12px] font-semibold text-ink-muted">Appearance</div>
        <RadioGroup
          aria-label="Appearance theme"
          value={props.theme === "warm-stone" ? "daylight" : props.theme}
          onValueChange={(next) => {
            if (next !== null) props.onChangeTheme(next);
          }}
          className="mb-4 grid grid-cols-3 gap-2.5"
        >
          {THEME_OPTIONS.map((opt) => (
            <Radio
              key={opt.id}
              value={opt.id}
              className="flex cursor-pointer flex-col gap-1.5 rounded-[10px] border-[1.5px] border-hairline-strong p-2 text-left transition-colors hover:bg-surface-hover data-[checked]:border-accent data-[checked]:bg-surface-selected"
            >
              <ThemePreviewSwatch id={opt.id} />
              <span className="text-[12.5px] font-semibold text-ink">{opt.label}</span>
            </Radio>
          ))}
        </RadioGroup>

        <div className="mb-2 text-[12px] font-semibold text-ink-muted">App icon</div>
        <RadioGroup
          aria-label="App icon"
          value={props.appIcon}
          onValueChange={(next) => {
            if (next !== null) props.onChangeAppIcon(next);
          }}
          className="mb-4 grid grid-cols-3 gap-2.5"
        >
          {ICON_OPTIONS.map((opt) => (
            <Radio
              key={opt.id}
              value={opt.id}
              className="flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border-[1.5px] border-hairline-strong px-3 py-2.5 text-center transition-colors hover:bg-surface-hover data-[checked]:border-accent data-[checked]:bg-surface-selected"
            >
              <AppIconTile theme={opt.id} size="md" />
              <span className="text-[12.5px] font-semibold text-ink">{opt.label}</span>
            </Radio>
          ))}
        </RadioGroup>

        <SettingsSourcesSection
          sources={props.sources}
          onOpenSourceSetup={props.onOpenSourceSetup}
        />
        <SettingsBehaviorSection
          unloadOnClose={props.unloadOnClose}
          launchAtLogin={props.launchAtLogin}
          onChangeUnloadOnClose={props.onChangeUnloadOnClose}
          onChangeLaunchAtLogin={props.onChangeLaunchAtLogin}
        />
        <SettingsSafetySection
          daemonMode={props.daemonMode}
          allowSend={props.allowSend}
          allowWriteback={props.allowWriteback}
          onChangeSafetyMode={props.onChangeSafetyMode}
        />
      </div>

      <SettingsFooter
        daemonVersion={props.daemonVersion}
        checkingUpdates={checkingUpdates}
        onOpenSourceSetup={props.onOpenSourceSetup}
        onCheckUpdates={handleCheckUpdates}
      />
    </OverlayShell>
  );
}
