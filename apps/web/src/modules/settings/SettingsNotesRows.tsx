import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { MissingAccessRow } from "../accounts/MissingAccessRow.tsx";
import { SourcePartRows } from "../accounts/SourcePartRows.tsx";
import { usePermissionChecks } from "../accounts/usePermissionChecks.ts";
import { useOptimisticToggle } from "./useOptimisticToggle.ts";

/** Every folder of Apple Notes, and whether Notes has its place in the sidebar. */
export function SettingsNotesRows({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  const { canReadFiles } = usePermissionChecks(ws, { scope: "none" });
  const config = ws.sourceConfigs?.notes;
  const sidebarToggle = useOptimisticToggle({
    key: "notes:placement",
    value: config?.placement === "sidebar",
    revision: ws.revision,
    onToggle: (next) => ws.saveSourceConfig("notes", { placement: next ? "sidebar" : "search" }),
  });
  return (
    <>
      <SettingGroup heading="Folders">
        <MissingAccessRow ws={ws} needs="files" />
        <SourcePartRows source="notes" revision={ws.revision} canRead={canReadFiles} />
      </SettingGroup>
      {config !== undefined && (
        <SettingGroup heading="Sidebar">
          <SettingRow name="Show Notes in the sidebar">
            <ToggleSwitch
              checked={sidebarToggle.checked}
              onChange={sidebarToggle.toggle}
              label="Show Notes in the sidebar"
            />
          </SettingRow>
        </SettingGroup>
      )}
    </>
  );
}
