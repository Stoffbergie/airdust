import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { useOptimisticToggle } from "../lib/useOptimisticToggle.ts";
import { usePermissionChecks } from "../lib/usePermissionChecks.ts";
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
  const { canReadFiles } = usePermissionChecks(ws, { scope: "none" });
  const config = ws.sourceConfigs?.reminders;
  const inboxToggle = useOptimisticToggle({
    key: "reminders:surfaceInInbox",
    value: config?.surfaceInInbox ?? true,
    revision: ws.revision,
    onToggle: (surfaceInInbox) => ws.saveSourceConfig("reminders", { surfaceInInbox }),
  });
  return (
    <>
      <SettingGroup heading="Lists">
        <MissingAccessRow ws={ws} needs="files" />
        <SourcePartRows source="reminders" revision={ws.revision} canRead={canReadFiles} />
      </SettingGroup>
      {config !== undefined && (
        <SettingGroup heading="Comes into your inbox">
          <SettingRow name="Show them in the inbox when due">
            <ToggleSwitch
              checked={inboxToggle.checked}
              onChange={inboxToggle.toggle}
              label="Show them in the inbox when due"
            />
          </SettingRow>
        </SettingGroup>
      )}
      <SettingGroup heading="Airdust can change">
        <SafetySwitchRow ws={ws} permission="allowReminderChanges" />
      </SettingGroup>
    </>
  );
}
