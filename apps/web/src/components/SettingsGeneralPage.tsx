import { useEffect, useRef, useSyncExternalStore } from "react";

import {
  checkDesktopForUpdates,
  type DesktopUpdateCheckResult,
  openExternalLink,
} from "../lib/desktopHost.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { useDefaultEmailApp } from "../lib/useDefaultEmailApp.ts";
import { useRestoreButtonFocus } from "../lib/useRestoreButtonFocus.ts";
import { MacAccessSettings } from "./MacAccessSettings.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";
import { VoiceTextSetting } from "./VoiceTextSetting.tsx";

const CHECK_LABELS = {
  idle: "Check now",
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

function announceCheck(isChecking: boolean, result: DesktopUpdateCheckResult | undefined): string {
  if (isChecking) return "Checking for updates";
  if (result === undefined) return "";
  if (result.status === "up_to_date") return "Up to date";
  return describeCheck(result) ?? "";
}

/** A build between two versions says how many changes later it is, and its commit. */
function nameVersion(version: string, build: string | undefined): string {
  if (build === undefined) return `Airdust ${version}`;
  const [changes, commit] = build.split(".");
  return `Airdust ${version} + ${changes} changes (${commit})`;
}

function UpdatesRow({
  version,
  build,
}: {
  readonly version: string | undefined;
  readonly build: string | undefined;
}) {
  const { isChecking, result } = useSyncExternalStore(
    subscribeUpdateState,
    () => updateState,
    () => updateState,
  );
  const { buttonRef, rememberFocus } = useRestoreButtonFocus(isChecking);
  const currentVersion = version === undefined ? "Airdust" : nameVersion(version, build);
  const releaseUrl = result?.status === "update_available" ? result.releaseUrl : undefined;
  return (
    <SettingRow name={currentVersion} detail={isChecking ? undefined : describeCheck(result)}>
      <span role="status" aria-live="polite" className="sr-only">
        {announceCheck(isChecking, result)}
      </span>
      {releaseUrl !== undefined && (
        <ActionButton tone="ghost" onClick={() => openExternalLink(releaseUrl)}>
          What’s new
        </ActionButton>
      )}
      {isChecking ? (
        <span className="px-2 text-[13.5px] font-medium text-ink-muted">Checking</span>
      ) : (
        <ActionButton
          ref={buttonRef}
          tone="soft"
          onClick={() => {
            rememberFocus();
            runUpdateCheck(version ?? "");
          }}
        >
          {CHECK_LABELS[result?.status ?? "idle"]}
        </ActionButton>
      )}
    </SettingRow>
  );
}

function DefaultEmailAppRow() {
  const { isDefault, makeDefault } = useDefaultEmailApp();
  const chosenRef = useRef<HTMLSpanElement>(null);
  const wasAskedRef = useRef(false);
  useEffect(() => {
    if (isDefault !== true || !wasAskedRef.current) return;
    wasAskedRef.current = false;
    const isFocusLost = document.activeElement?.contains(chosenRef.current) ?? true;
    if (isFocusLost) chosenRef.current?.focus();
  }, [isDefault]);
  if (isDefault === undefined) return null;
  return (
    <SettingRow name="Default email app">
      <span role="status" aria-live="polite" className="sr-only">
        {isDefault ? "Airdust is the default email app" : ""}
      </span>
      {isDefault ? (
        <span
          ref={chosenRef}
          tabIndex={-1}
          className="px-2 text-[13.5px] font-medium text-ink-muted outline-none"
        >
          Airdust
        </span>
      ) : (
        <ActionButton
          tone="soft"
          onClick={() => {
            wasAskedRef.current = true;
            void makeDefault();
          }}
        >
          Make default
        </ActionButton>
      )}
    </SettingRow>
  );
}

/** How Airdust runs, what macOS lets it see, and its version. */
export function SettingsGeneralPage({
  ws,
}: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
}) {
  return (
    <SettingsPageFrame title="General">
      <SettingGroup>
        <SettingRow name="Open at login">
          <ToggleSwitch
            checked={ws.launchAtLogin}
            onChange={ws.setLaunchAtLogin}
            label="Open at login"
          />
        </SettingRow>
        <DefaultEmailAppRow />
        <SettingRow name="Free up memory when the window is closed">
          <ToggleSwitch
            checked={ws.unloadOnClose}
            onChange={ws.setUnloadOnClose}
            label="Free up memory when the window is closed"
          />
        </SettingRow>
        <VoiceTextSetting />
      </SettingGroup>
      {ws.snapshot !== null && <MacAccessSettings ws={ws} />}
      <SettingGroup heading="Version">
        <UpdatesRow version={ws.snapshot?.daemonVersion} build={ws.snapshot?.daemonBuild} />
      </SettingGroup>
    </SettingsPageFrame>
  );
}
