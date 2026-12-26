import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { X } from "lucide-react";

import type { SafetySwitches } from "@airdust/contracts";

import { APPEARANCES, type Look } from "../lib/look.ts";
import type { AppIconTheme, SourceSetupId, SourceStatusSummary } from "../lib/workspaceTypes.ts";
import { SettingsFooter } from "./SettingsFooter.tsx";
import { SettingsSafetySection } from "./SettingsSafetySection.tsx";
import { ThemePicker } from "./ThemePicker.tsx";
import { AppIconTile } from "./ui/app-icon-tile.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SettingsModalProps {
  readonly workspaceLoaded: boolean;
  readonly look: Look;
  readonly appIcon: AppIconTheme;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly daemonVersion: string;
  readonly daemonMode: "live" | "local-fixtures";
  readonly safety: SafetySwitches | null;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly notesCount: number;
  readonly remindersCount: number;
  readonly stagedOutboxCount: number;
  readonly onChangeLook: (patch: Partial<Look>) => void;
  readonly onChangeAppIcon: (icon: AppIconTheme) => void;
  readonly onChangeUnloadOnClose: (next: boolean) => void;
  readonly onChangeLaunchAtLogin: (next: boolean) => void;
  readonly onChangeSafetyMode: (patch: Partial<SafetySwitches>) => Promise<boolean>;
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onClose: () => void;
}

const ICON_OPTIONS: ReadonlyArray<{ readonly id: AppIconTheme; readonly label: string }> = [
  { id: "cobalt", label: "Cobalt" },
  { id: "carbon", label: "Carbon" },
  { id: "stone", label: "Warm stone" },
];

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

/**
 * Settings overlay matching Doop `14` (`600px`, five themes, light or dark, clean Sources &
 * Behavior).
 */
export function SettingsModal(props: SettingsModalProps) {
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
        <ThemePicker value={props.look.theme} onChange={(theme) => props.onChangeLook({ theme })} />
        <div className="mt-4 mb-4 flex items-center justify-between border-t border-hairline pt-3">
          <span className="text-[13.5px] font-medium text-ink">Light or dark</span>
          <SegmentedTabs
            ariaLabel="Light or dark"
            value={props.look.appearance}
            options={APPEARANCES}
            onChange={(appearance) => props.onChangeLook({ appearance })}
          />
        </div>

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

        {props.workspaceLoaded && (
          <SettingsSourcesSection
            sources={props.sources}
            onOpenSourceSetup={props.onOpenSourceSetup}
          />
        )}
        <SettingsBehaviorSection
          unloadOnClose={props.unloadOnClose}
          launchAtLogin={props.launchAtLogin}
          onChangeUnloadOnClose={props.onChangeUnloadOnClose}
          onChangeLaunchAtLogin={props.onChangeLaunchAtLogin}
        />
        {props.safety !== null && (
          <SettingsSafetySection
            daemonMode={props.daemonMode}
            safety={props.safety}
            onChangeSafetyMode={props.onChangeSafetyMode}
          />
        )}
      </div>

      <SettingsFooter
        workspaceLoaded={props.workspaceLoaded}
        daemonVersion={props.daemonVersion}
        onOpenSourceSetup={props.onOpenSourceSetup}
      />
    </OverlayShell>
  );
}
