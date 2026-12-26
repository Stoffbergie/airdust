import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { MissingAccessRow } from "./MissingAccessRow.tsx";
import { SafetySwitchRow } from "./SafetySwitchRow.tsx";
import { SourcePartRows } from "./SourcePartRows.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

/** Every list of Apple Reminders, whether due ones come into the inbox, and what may be changed. */
export function SettingsRemindersRows({
  ws,
}: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
}) {
  const config = ws.sourceConfigs?.reminders;
  return (
    <>
      <SettingGroup>
        <MissingAccessRow ws={ws} needs="files" />
        <SourcePartRows source="reminders" revision={ws.revision} />
      </SettingGroup>
      {config !== undefined && (
        <SettingGroup heading="Inbox">
          <SettingRow name="Show them in the inbox when due">
            <ToggleSwitch
              checked={config.surfaceInInbox}
              onChange={(surfaceInInbox) => ws.saveSourceConfig("reminders", { surfaceInInbox })}
              label="Show them in the inbox when due"
            />
          </SettingRow>
        </SettingGroup>
      )}
      <SettingGroup heading="Airdust can do">
        <SafetySwitchRow ws={ws} permission="allowReminderChanges" />
      </SettingGroup>
    </>
  );
}
