import { resolveAccountCalendarColor } from "../lib/calendarColors.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { usePermissionChecks } from "../lib/usePermissionChecks.ts";
import { MissingAccessRow } from "./MissingAccessRow.tsx";
import { SafetySwitchRow } from "./SafetySwitchRow.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

/** Every calendar with its colour, and what Airdust may do with events. */
export function SettingsCalendarRows({
  ws,
}: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
}) {
  const { canReadCalendars } = usePermissionChecks(ws);
  const calendars = ws.accounts.filter((account) => account.source === "calendar");
  return (
    <>
      <SettingGroup>
        <MissingAccessRow ws={ws} needs="calendars" />
        {calendars.length === 0 && canReadCalendars && <SettingRow name="No calendars found" />}
        {calendars.map((calendar) => {
          const { id: accountId, displayName, label } = calendar;
          return (
            <SettingRow
              key={accountId}
              name={displayName}
              note={displayName.startsWith(label) ? undefined : label}
              icon={
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ background: resolveAccountCalendarColor(calendar, accountId) }}
                />
              }
            >
              <ToggleSwitch
                checked={calendar.enabled}
                onChange={(enabled) => void ws.updateAccount({ accountId, enabled })}
                label={displayName}
              />
            </SettingRow>
          );
        })}
        {ws.daemonMode === "local-fixtures" && ws.sourceConfigs !== null && (
          <SettingRow
            name="Teams meetings"
            icon={
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: "var(--ev-teams-dot)" }}
              />
            }
          >
            <ToggleSwitch
              checked={ws.sourceConfigs.calendar.cals.teams}
              onChange={(teams) => ws.saveSourceConfig("calendar", { cals: { teams } })}
              label="Teams meetings"
            />
          </SettingRow>
        )}
      </SettingGroup>
      <SettingGroup heading="Airdust can do">
        <SafetySwitchRow ws={ws} permission="allowCalendarChanges" />
      </SettingGroup>
    </>
  );
}
