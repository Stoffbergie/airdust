import { resolveAccountCalendarColor } from "../lib/calendarColors.ts";
import { nameCalendars } from "../lib/calendarNames.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { useOptimisticToggle } from "../lib/useOptimisticToggle.ts";
import { usePermissionChecks } from "../lib/usePermissionChecks.ts";
import type { AccountSummary } from "../lib/workspaceTypes.ts";
import { MissingAccessRow } from "./MissingAccessRow.tsx";
import { SafetySwitchRow } from "./SafetySwitchRow.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

function CalendarAccountRow({
  ws,
  calendar,
}: {
  readonly ws: Workspace;
  readonly calendar: AccountSummary;
}) {
  const { id: accountId, displayName, label } = calendar;
  const { checked, toggle } = useOptimisticToggle({
    key: accountId,
    value: calendar.enabled,
    revision: ws.revision,
    onToggle: (enabled) => ws.updateAccount({ accountId, enabled }),
  });
  const isSameName = displayName.trim().toLowerCase() === label.trim().toLowerCase();
  const note = isSameName ? undefined : label;
  const switchLabel = note === undefined ? displayName : `${displayName}, ${note}`;
  return (
    <SettingRow
      name={displayName}
      note={note}
      icon={
        <span
          aria-hidden="true"
          className="h-2.5 w-2.5 rounded-full"
          style={{ background: resolveAccountCalendarColor(calendar, accountId) }}
        />
      }
    >
      <ToggleSwitch checked={checked} onChange={toggle} label={switchLabel} />
    </SettingRow>
  );
}

function SampleTeamsMeetingsRow({
  ws,
  checked,
}: {
  readonly ws: Workspace;
  readonly checked: boolean;
}) {
  const toggle = useOptimisticToggle({
    key: "calendar:teams",
    value: checked,
    revision: ws.revision,
    onToggle: (teams) => ws.saveSourceConfig("calendar", { cals: { teams } }),
  });
  return (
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
      <ToggleSwitch checked={toggle.checked} onChange={toggle.toggle} label="Teams meetings" />
    </SettingRow>
  );
}

/** Every calendar with its colour, and what Airdust may do with events. */
export function SettingsCalendarRows({ ws }: { readonly ws: Workspace }) {
  const { canReadCalendars } = usePermissionChecks(ws, { scope: "none" });
  const calendars = nameCalendars(ws.accounts).filter((account) => account.source === "calendar");
  return (
    <>
      <SettingGroup heading="Calendars">
        <MissingAccessRow ws={ws} needs="calendars" />
        {calendars.length === 0 && canReadCalendars && <SettingRow name="No calendars found" />}
        {calendars.map((calendar) => (
          <CalendarAccountRow key={calendar.id} ws={ws} calendar={calendar} />
        ))}
        {ws.daemonMode === "local-fixtures" && ws.sourceConfigs !== null && (
          <SampleTeamsMeetingsRow ws={ws} checked={ws.sourceConfigs.calendar.cals.teams} />
        )}
      </SettingGroup>
      <SettingGroup heading="Airdust can change">
        <SafetySwitchRow ws={ws} permission="allowCalendarChanges" />
      </SettingGroup>
    </>
  );
}
