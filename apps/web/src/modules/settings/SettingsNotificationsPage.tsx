import type { AccountSummary } from "@airdust/contracts";

import { ActionButton } from "../../ui/controls/action-button.tsx";
import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { Icon } from "../../ui/icons/icon.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import { openDesktopSystemSettings } from "../../window/desktopHost.ts";
import {
  describeAppButton,
  listNotifyingApps,
  type OtherNotifyingApp,
} from "../notifications/notifyingApps.ts";
import { useNotifications } from "../notifications/useNotifications.ts";

function OtherAppRow({ app }: { readonly app: OtherNotifyingApp }) {
  return (
    <SettingRow name={app.name} note={app.note} icon={<SourceBrandIcon kind={app.id} size={18} />}>
      <ActionButton
        tone={app.isQuiet ? "ghost" : "soft"}
        size="sm"
        aria-label={describeAppButton(app)}
        onClick={() => void openDesktopSystemSettings(`notifications-${app.id}`)}
      >
        {app.isQuiet && <Icon name="check" size="small" />}
        {app.isQuiet ? "Off" : "Turn off"}
      </ActionButton>
    </SettingRow>
  );
}

/**
 * Turns the notifications of Airdust on, which is when macOS asks. Then it leads to where macOS
 * turns off those of the other apps, which only the person can do.
 */
export function SettingsNotificationsPage({
  accounts,
  opensAtLogin,
}: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly opensAtLogin: boolean;
}) {
  const { view, hasFailed, refresh, isOn, isChanging, turn } = useNotifications();
  if (view === null) {
    return (
      <SettingsPageFrame title="Notifications">
        {hasFailed && (
          <SettingGroup>
            <SettingRow name="Could not check notifications">
              <ActionButton tone="soft" size="sm" onClick={refresh}>
                Try again
              </ActionButton>
            </SettingRow>
          </SettingGroup>
        )}
      </SettingsPageFrame>
    );
  }
  if (view.access === "unavailable" && !view.isOn) {
    return (
      <SettingsPageFrame title="Notifications">
        <SettingGroup>
          <SettingRow name="macOS does not offer notifications for Airdust here" />
        </SettingGroup>
      </SettingsPageFrame>
    );
  }
  const isBlocked = view.access === "denied";
  const otherApps = view.access === "granted" && isOn ? listNotifyingApps(accounts, view) : [];
  return (
    <SettingsPageFrame title="Notifications">
      <SettingGroup>
        <SettingRow
          name="Notifications from Airdust"
          note={isBlocked ? "Blocked by macOS" : undefined}
          detail={
            isOn && !opensAtLogin ? "After a restart they start once you open Airdust" : undefined
          }
        >
          {isBlocked && (
            <ActionButton
              tone="soft"
              size="sm"
              onClick={() => void openDesktopSystemSettings("notifications")}
            >
              Open System Settings
            </ActionButton>
          )}
          <ToggleSwitch
            checked={isOn}
            disabled={isChanging}
            onChange={turn}
            label="Notifications"
          />
        </SettingRow>
      </SettingGroup>
      {otherApps.length > 0 && (
        <SettingGroup
          heading="Notified twice?"
          note="These apps can notify you as well. Only you can switch that off: the button opens System Settings, where you turn off “Allow notifications”."
        >
          {otherApps.map((app) => (
            <OtherAppRow key={app.id} app={app} />
          ))}
        </SettingGroup>
      )}
    </SettingsPageFrame>
  );
}
