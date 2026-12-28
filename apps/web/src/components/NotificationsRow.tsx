import { openDesktopSystemSettings } from "../lib/desktopHost.ts";
import { useNotifications } from "../lib/useNotifications.ts";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

/** Turns notifications on, which is when macOS asks, or shows the way when macOS blocks them. */
export function NotificationsRow({ opensAtLogin }: { readonly opensAtLogin: boolean }) {
  const { view, isChanging, turn } = useNotifications();
  if (view === null || (view.access === "unavailable" && !view.isOn)) return null;
  const isBlocked = view.access === "denied";
  const isOn = view.isOn && !isBlocked && view.access !== "not_asked";
  const waitsForOpening = isOn && !opensAtLogin;
  return (
    <SettingRow
      name="Notifications"
      note={isBlocked ? "Blocked by macOS" : undefined}
      detail={waitsForOpening ? "After a restart they start once you open Airdust" : undefined}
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
      <ToggleSwitch checked={isOn} disabled={isChanging} onChange={turn} label="Notifications" />
    </SettingRow>
  );
}
