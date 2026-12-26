import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import type { SafetySwitches } from "@airdust/contracts";

import { APPEARANCES, type Look } from "../lib/look.ts";
import type { AppIconTheme, SourceSetupId, SourceStatusSummary } from "../lib/workspaceTypes.ts";
import { SettingsFooter } from "./SettingsFooter.tsx";
import { SettingsOfflineSection } from "./SettingsOfflineSection.tsx";
import { SettingsSafetySection } from "./SettingsSafetySection.tsx";
import { ThemePicker } from "./ThemePicker.tsx";
import { AppIconTile } from "./ui/app-icon-tile.tsx";
import { CloseButton } from "./ui/close-button.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SettingsModalProps {
  readonly workspaceLoaded: boolean;
  readonly look: Look;
  readonly appIcon: AppIconTheme;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly isStayingOffline: boolean;
  readonly revision: number;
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
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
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
    <SettingGroup heading="This Mac">
      <SettingRow name="Open at login">
        <ToggleSwitch
          checked={props.launchAtLogin}
          onChange={props.onChangeLaunchAtLogin}
          label="Open at login"
        />
      </SettingRow>
      <SettingRow name="Free up memory when the window is closed">
        <ToggleSwitch
          checked={props.unloadOnClose}
          onChange={props.onChangeUnloadOnClose}
          label="Free up memory when the window is closed"
        />
      </SettingRow>
    </SettingGroup>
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
        <CloseButton label="Close settings" onClick={props.onClose} />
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
        {props.workspaceLoaded && (
          <SettingsOfflineSection
            isStayingOffline={props.isStayingOffline}
            revision={props.revision}
            onStayOffline={props.onStayOffline}
          />
        )}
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
