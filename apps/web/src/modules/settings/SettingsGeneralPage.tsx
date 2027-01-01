import { useEffect, useRef } from "react";

import { ActionButton } from "../../ui/controls/action-button.tsx";
import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import { UpdatesRow } from "../../window/UpdatesRow.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { MacAccessSettings } from "../accounts/MacAccessSettings.tsx";
import { VoiceTextSetting } from "../voice/VoiceTextSetting.tsx";
import { CreditsSetting } from "./CreditsSetting.tsx";
import { useDefaultEmailApp } from "./useDefaultEmailApp.ts";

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
      <CreditsSetting />
    </SettingsPageFrame>
  );
}
