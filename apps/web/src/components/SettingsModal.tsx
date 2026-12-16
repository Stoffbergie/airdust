import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import { DEFAULT_SOCKET_NAME } from "@airdust/client-runtime/daemonAddress";

import type {
  AppIconTheme,
  SourceSetupId,
  SourceStatusSummary,
  ThemeId,
} from "../lib/workspaceTypes.ts";
import { AppIconTile } from "./ui/app-icon-tile.tsx";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SettingsModalProps {
  readonly theme: ThemeId;
  readonly appIcon: AppIconTheme;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly onChangeTheme: (theme: ThemeId) => void;
  readonly onChangeAppIcon: (icon: AppIconTheme) => void;
  readonly onChangeUnloadOnClose: (next: boolean) => void;
  readonly onChangeLaunchAtLogin: (next: boolean) => void;
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onClose: () => void;
}

const THEME_OPTIONS: ReadonlyArray<{ readonly id: ThemeId; readonly label: string }> = [
  { id: "system", label: "Match system" },
  { id: "daylight", label: "Daylight" },
  { id: "warm-stone", label: "Warm stone" },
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
      <span className="grid h-10 grid-cols-2 overflow-hidden rounded-[6px] border border-hairline-strong">
        <span data-theme="daylight" className="grid grid-cols-[12px_1fr] bg-[var(--sidebar-bg)]">
          <span className="border-r border-[var(--hairline)] bg-[var(--sidebar-bg)]" />
          <span className="bg-[var(--sheet-canvas)]" />
        </span>
        <span
          data-theme="cold-carbon"
          className="grid grid-cols-[12px_1fr] border-l border-hairline-strong bg-[var(--sidebar-bg)]"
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
      className="grid h-10 grid-cols-[18px_28px_1fr] overflow-hidden rounded-[6px] border border-hairline-strong bg-[var(--sheet-canvas)]"
    >
      <span className="border-r border-[var(--hairline)] bg-[var(--sidebar-bg)]" />
      <span className="border-r border-[var(--hairline)] bg-[var(--sheet-list)]" />
      <span className="bg-[var(--sheet-canvas)]" />
    </span>
  );
}

function ThemeRadioGrid({
  theme,
  onChangeTheme,
}: {
  readonly theme: ThemeId;
  readonly onChangeTheme: (theme: ThemeId) => void;
}) {
  return (
    <RadioGroup
      aria-label="Appearance theme"
      value={theme}
      onValueChange={(next) => {
        if (next !== null) {
          onChangeTheme(next);
        }
      }}
      className="mb-4 grid grid-cols-4 gap-2"
    >
      {THEME_OPTIONS.map((opt) => (
        <Radio
          key={opt.id}
          value={opt.id}
          className="flex cursor-pointer flex-col gap-1.5 rounded-[10px] border-[1.5px] border-hairline-strong p-2 text-left transition-colors hover:bg-surface-hover data-[checked]:border-accent data-[checked]:bg-surface-selected"
        >
          <ThemePreviewSwatch id={opt.id} />
          <span className="text-[12px] font-semibold text-ink">{opt.label}</span>
        </Radio>
      ))}
    </RadioGroup>
  );
}

function AppIconRadioGrid({
  appIcon,
  onChangeAppIcon,
}: {
  readonly appIcon: AppIconTheme;
  readonly onChangeAppIcon: (icon: AppIconTheme) => void;
}) {
  return (
    <RadioGroup
      aria-label="App icon"
      value={appIcon}
      onValueChange={(next) => {
        if (next !== null) {
          onChangeAppIcon(next);
        }
      }}
      className="mb-5 grid grid-cols-3 gap-2.5"
    >
      {ICON_OPTIONS.map((opt) => (
        <Radio
          key={opt.id}
          value={opt.id}
          className="flex cursor-pointer flex-col items-center gap-2 rounded-[10px] border-[1.5px] border-hairline-strong px-3 py-3 text-center transition-colors hover:bg-surface-hover data-[checked]:border-accent data-[checked]:bg-surface-selected"
        >
          <AppIconTile theme={opt.id} size="md" />
          <span className="text-[12.5px] font-semibold text-ink">{opt.label}</span>
        </Radio>
      ))}
    </RadioGroup>
  );
}

export function SettingsModal({
  theme,
  appIcon,
  unloadOnClose,
  launchAtLogin,
  sources,
  onChangeTheme,
  onChangeAppIcon,
  onChangeUnloadOnClose,
  onChangeLaunchAtLogin,
  onOpenSourceSetup,
  onClose,
}: SettingsModalProps) {
  return (
    <OverlayShell onClose={onClose} title="Settings" widthClass="w-[600px]">
      <header className="flex h-[54px] items-center justify-between border-b border-hairline pr-4 pl-5">
        <span className="text-[14.5px] font-semibold text-ink">Settings</span>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer text-[12.5px] font-semibold text-ink hover:underline"
        >
          Done
        </button>
      </header>

      <div className="flex max-h-[75vh] flex-col overflow-y-auto px-5 pt-4 pb-3">
        <div className="mb-2 text-[12px] font-semibold text-ink-muted">Appearance</div>
        <ThemeRadioGrid theme={theme} onChangeTheme={onChangeTheme} />

        <div className="mb-2 text-[12px] font-semibold text-ink-muted">App icon</div>
        <AppIconRadioGrid appIcon={appIcon} onChangeAppIcon={onChangeAppIcon} />

        <div className="mb-1 text-[12px] font-semibold text-ink-muted">Sources</div>
        <div className="mb-4 border-t border-hairline">
          {sources.map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => onOpenSourceSetup(src.id)}
              className="flex w-full cursor-pointer items-center justify-between border-b border-hairline py-2.5 text-left last:border-b-0 hover:opacity-80"
            >
              <div>
                <span
                  className={`text-[13.5px] font-medium ${
                    src.configured ? "text-ink" : "text-ink-secondary"
                  }`}
                >
                  {src.name}
                </span>
                <span className="ml-2 text-[12px] text-ink-muted">{src.summary}</span>
              </div>
              <span className="text-[12.5px] font-semibold text-ink">
                {src.configured ? "Configure…" : "Set up…"}
              </span>
            </button>
          ))}
        </div>

        <div className="mb-1 text-[12px] font-semibold text-ink-muted">App behavior</div>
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
              checked={unloadOnClose}
              onChange={onChangeUnloadOnClose}
              label="Unload interface when window closes"
            />
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <span className="text-[13.5px] font-medium text-ink">Launch at login</span>
            <ToggleSwitch
              checked={launchAtLogin}
              onChange={onChangeLaunchAtLogin}
              label="Launch at login"
            />
          </div>
        </div>
      </div>

      <footer className="flex h-11 items-center justify-between border-t border-hairline bg-surface-subtle px-5 text-[12px] text-ink-muted">
        <span title={DEFAULT_SOCKET_NAME}>Airdust 1.0 · Local service running</span>
        <button
          type="button"
          onClick={() => onOpenSourceSetup("choose")}
          className="cursor-pointer font-medium text-ink-secondary hover:text-ink"
        >
          Run onboarding…
        </button>
      </footer>
    </OverlayShell>
  );
}
