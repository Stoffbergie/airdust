import { ActionButton } from "../../ui/controls/action-button.tsx";
import { SettingRow } from "../../ui/setting-row.tsx";
import { openDesktopSystemSettings } from "../../window/desktopHost.ts";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { usePermissionChecks } from "./usePermissionChecks.ts";

/** Says that macOS keeps Airdust out of an app, with the way to let it in. Nothing otherwise. */
export function MissingAccessRow(props: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly needs: "files" | "calendars";
}) {
  const { ws, needs } = props;
  const { canReadFiles, canReadCalendars, canAskForCalendars } = usePermissionChecks(ws, {
    scope: needs,
  });
  if (needs === "files" ? canReadFiles : canReadCalendars) return null;
  if (needs === "calendars" && canAskForCalendars) {
    return (
      <SettingRow name="Airdust may not see your calendars yet">
        <ActionButton onClick={() => void ws.askForCalendarAccess()}>Allow</ActionButton>
      </SettingRow>
    );
  }
  const name = needs === "files" ? "Full Disk Access is off" : "Airdust may not see your calendars";
  return (
    <SettingRow name={name}>
      <ActionButton
        onClick={() =>
          void openDesktopSystemSettings(needs === "files" ? "full-disk-access" : "calendars")
        }
      >
        Open System Settings
      </ActionButton>
    </SettingRow>
  );
}
