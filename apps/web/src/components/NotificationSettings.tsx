import { Check } from "lucide-react";

import type { AccountSummary } from "@airdust/contracts";

import { openDesktopSystemSettings } from "../lib/desktopHost.ts";
import { listNotifyingApps, type OtherNotifyingApp } from "../lib/notifyingApps.ts";
import { useNotifications } from "../lib/useNotifications.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

function OtherAppRow({ app }: { readonly app: OtherNotifyingApp }) {
  return (
    <SettingRow name={app.name} note={app.note} icon={<SourceBrandIcon kind={app.id} size={18} />}>
      {app.isQuiet ? (
        <span className="flex items-center gap-1.5 text-[13.5px] text-ink-muted">
          <Check size={15} aria-hidden="true" />
          Off
        </span>
      ) : (
        <ActionButton
          tone="soft"
          size="sm"
          aria-label={`Turn off the notifications of ${app.name} in System Settings`}
          onClick={() => void openDesktopSystemSettings(`notifications-${app.id}`)}
        >
          Turn off
        </ActionButton>
      )}
    </SettingRow>
  );
}

/**
 * Turns the notifications of Airdust on, which is when macOS asks. Then it leads to where macOS
 * turns off those of the other apps, which only the person can do.
 */
export function NotificationSettings({
  accounts,
  opensAtLogin,
}: {
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly opensAtLogin: boolean;
}) {
  const { view, isOn, isChanging, turn } = useNotifications();
  if (view === null || (view.access === "unavailable" && !view.isOn)) return null;
  const isBlocked = view.access === "denied";
  const otherApps = view.access === "granted" && isOn ? listNotifyingApps(accounts, view) : [];
  return (
    <>
      <SettingGroup heading="Notifications">
        <SettingRow
          name="Airdust"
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
        <SettingGroup heading="Notified twice? Switch off “Allow notifications” for the other apps">
          {otherApps.map((app) => (
            <OtherAppRow key={app.id} app={app} />
          ))}
        </SettingGroup>
      )}
    </>
  );
}
