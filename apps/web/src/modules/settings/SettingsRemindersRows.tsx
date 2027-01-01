import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { MissingAccessRow } from "../accounts/MissingAccessRow.tsx";
import { SourcePartRows } from "../accounts/SourcePartRows.tsx";
import { usePermissionChecks } from "../accounts/usePermissionChecks.ts";
import { useOptimisticToggle } from "./useOptimisticToggle.ts";

/** Every list of Apple Reminders, and whether due ones come into the inbox. */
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
        <SettingGroup heading="Comes into Chats">
          <SettingRow name="Show them in Chats when due">
            <ToggleSwitch
              checked={inboxToggle.checked}
              onChange={inboxToggle.toggle}
              label="Show them in Chats when due"
            />
          </SettingRow>
        </SettingGroup>
      )}
    </>
  );
}
