import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { useOptimisticToggle } from "../lib/useOptimisticToggle.ts";
import { usePermissionChecks } from "../lib/usePermissionChecks.ts";
import { MissingAccessRow } from "./MissingAccessRow.tsx";
import { SourcePartRows } from "./SourcePartRows.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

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
