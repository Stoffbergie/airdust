import { useSyncExternalStore } from "react";

import {
  checkDesktopForUpdates,
  type DesktopUpdateCheckResult,
  openExternalLink,
} from "../lib/desktopHost.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const CHECK_LABELS = {
  idle: "Check now",
  checking: "Checking",
  up_to_date: "Up to date",
  update_available: "Check now",
  error: "Check now",
};

interface UpdateCheckState {
  readonly isChecking: boolean;
  readonly result: DesktopUpdateCheckResult | undefined;
}

let updateState: UpdateCheckState = { isChecking: false, result: undefined };
const updateListeners = new Set<() => void>();

function setUpdateState(next: UpdateCheckState): void {
  updateState = next;
  for (const listener of updateListeners) listener();
}

function subscribeUpdateState(listener: () => void): () => void {
  updateListeners.add(listener);
  return () => updateListeners.delete(listener);
}

function runUpdateCheck(version: string): void {
  if (updateState.isChecking) return;
  setUpdateState({ isChecking: true, result: updateState.result });
  void checkDesktopForUpdates(version)
    .catch((): DesktopUpdateCheckResult => ({ status: "error", currentVersion: version }))
    .then((result) => setUpdateState({ isChecking: false, result }));
}

function describeCheck(result: DesktopUpdateCheckResult | undefined): string | undefined {
  if (result?.status === "error") return "Could not check right now";
  if (result?.status !== "update_available") return undefined;
  return `${result.latestVersion ?? "A new version"} is out. Run brew upgrade --cask airdust`;
}

function UpdatesRow({ version }: { readonly version: string }) {
  const { isChecking, result } = useSyncExternalStore(
    subscribeUpdateState,
    () => updateState,
    () => updateState,
  );
  const releaseUrl = result?.status === "update_available" ? result.releaseUrl : undefined;
  return (
    <SettingRow name="Updates" note={isChecking ? undefined : describeCheck(result)}>
      {releaseUrl !== undefined && (
        <ActionButton tone="ghost" onClick={() => openExternalLink(releaseUrl)}>
          What’s new
        </ActionButton>
      )}
      <ActionButton tone="soft" disabled={isChecking} onClick={() => runUpdateCheck(version)}>
        <span aria-live="polite">
          {CHECK_LABELS[isChecking ? "checking" : (result?.status ?? "idle")]}
        </span>
      </ActionButton>
    </SettingRow>
  );
}

/** What Airdust does on this Mac, its version and its updates. */
export function SettingsMacPage({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  const version = ws.snapshot?.daemonVersion;
  return (
    <SettingsPageFrame title="This Mac">
      <SettingGroup>
        <SettingRow name="Open at login">
          <ToggleSwitch
            checked={ws.launchAtLogin}
            onChange={ws.setLaunchAtLogin}
            label="Open at login"
          />
        </SettingRow>
        <SettingRow name="Free up memory when the window is closed">
          <ToggleSwitch
            checked={ws.unloadOnClose}
            onChange={ws.setUnloadOnClose}
            label="Free up memory when the window is closed"
          />
        </SettingRow>
      </SettingGroup>
      <SettingGroup heading={version === undefined ? "Airdust" : `Airdust ${version}`}>
        <UpdatesRow version={version ?? ""} />
      </SettingGroup>
    </SettingsPageFrame>
  );
}
