import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useState } from "react";

import { DEFAULT_SOCKET_NAME } from "@airdust/client-runtime/daemonAddress";

import type { SourceSetupId, SourceStatusSummary, ThemeId } from "../lib/workspaceTypes.ts";
import { OverlayShell } from "./ui/overlay-shell.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SettingsModalProps {
  readonly theme: ThemeId;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly onChangeTheme: (theme: ThemeId) => void;
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onClose: () => void;
}

const THEME_OPTIONS: ReadonlyArray<{ readonly id: ThemeId; readonly label: string }> = [
  { id: "system", label: "Match system" },
  { id: "daylight", label: "Daylight" },
  { id: "warm-stone", label: "Warm stone" },
  { id: "cold-carbon", label: "Cold carbon" },
];

function ThemePreviewSwatch({ id }: { readonly id: ThemeId }) {
  if (id === "system") {
    return (
      <span className="grid h-10 grid-cols-2 overflow-hidden rounded-[6px] border border-hairline-strong">
        <span className="grid grid-cols-[14px_1fr] gap-0.5 bg-gradient-to-br from-[#dce5fa] to-[#edf1fb] p-1">
          <span className="rounded-[2px] bg-white/70" />
          <span className="rounded-[2px] bg-white" />
        </span>
        <span className="grid grid-cols-[14px_1fr] gap-0.5 border-l border-hairline-strong bg-[#0f131f] p-1">
          <span className="rounded-[2px] bg-[#1c2234]" />
          <span className="rounded-[2px] bg-[#141926]" />
        </span>
      </span>
    );
  }
  if (id === "daylight") {
    return (
      <span className="grid h-10 grid-cols-[18px_26px_1fr] gap-0.5 rounded-[6px] border border-hairline-strong bg-gradient-to-br from-[#dce5fa] to-[#cbd6f0] p-1">
        <span className="rounded-[3px] bg-white/55" />
        <span className="rounded-[3px] bg-white/88" />
        <span className="rounded-[3px] bg-white" />
      </span>
    );
  }
  if (id === "warm-stone") {
    return (
      <span className="grid h-10 grid-cols-[18px_26px_1fr] gap-0.5 rounded-[6px] border border-hairline-strong bg-[#ece8df] p-1">
        <span className="rounded-[3px] bg-white/45" />
        <span className="rounded-[3px] bg-[#f8f6f2]" />
        <span className="rounded-[3px] bg-[#fcfbf8]" />
      </span>
    );
  }
  return (
    <span className="grid h-10 grid-cols-[18px_26px_1fr] gap-0.5 rounded-[6px] border border-white/12 bg-[#0d1018] p-1">
      <span className="rounded-[3px] bg-[#151a26]" />
      <span className="rounded-[3px] bg-[#1a2030]" />
      <span className="rounded-[3px] bg-[#111520]" />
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
      className="mb-5 grid grid-cols-4 gap-2"
    >
      {THEME_OPTIONS.map((opt) => (
        <Radio
          key={opt.id}
          value={opt.id}
          className="flex cursor-pointer flex-col gap-1.5 rounded-[10px] border-[1.5px] border-hairline-strong p-2 text-left transition-colors hover:bg-surface-hover data-[checked]:border-accent data-[checked]:bg-accent-soft/50"
        >
          <ThemePreviewSwatch id={opt.id} />
          <span className="text-[12px] font-semibold text-ink">{opt.label}</span>
        </Radio>
      ))}
    </RadioGroup>
  );
}

export function SettingsModal({
  theme,
  sources,
  onChangeTheme,
  onOpenSourceSetup,
  onClose,
}: SettingsModalProps) {
  const [unloadOnClose, setUnloadOnClose] = useState(true);
  const [launchAtLogin, setLaunchAtLogin] = useState(true);

  return (
    <OverlayShell onClose={onClose} title="Settings" widthClass="w-[600px]">
      <header className="flex h-[50px] items-center justify-between border-b border-hairline pr-4 pl-5">
        <span className="text-[14.5px] font-semibold text-ink">Settings</span>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer text-[12.5px] font-medium text-accent-deep hover:underline"
        >
          Done
        </button>
      </header>

      <div className="flex flex-col px-5 pt-4 pb-3">
        <div className="mb-2 text-[12px] font-semibold text-ink-muted">Appearance</div>
        <ThemeRadioGrid theme={theme} onChangeTheme={onChangeTheme} />

        <div className="mb-1 text-[12px] font-semibold text-ink-muted">Sources</div>
        <div className="mb-4 border-t border-hairline">
          {sources.map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => onOpenSourceSetup(src.id)}
              className="flex w-full cursor-pointer items-center justify-between border-b border-hairline py-2.5 text-left last:border-b-0 hover:opacity-85"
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
              <span className="text-[12.5px] font-semibold text-accent-deep">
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
              onChange={setUnloadOnClose}
              label="Unload interface when window closes"
            />
          </div>
          <div className="flex items-center justify-between gap-4 py-2.5">
            <span className="text-[13.5px] font-medium text-ink">Launch at login</span>
            <ToggleSwitch
              checked={launchAtLogin}
              onChange={setLaunchAtLogin}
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
