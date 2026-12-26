import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { MissingAccessRow } from "./MissingAccessRow.tsx";
import { SourcePartRows } from "./SourcePartRows.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

/** Every folder of Apple Notes, and whether Notes has its place in the sidebar. */
export function SettingsNotesRows({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  const config = ws.sourceConfigs?.notes;
  return (
    <>
      <SettingGroup>
        <MissingAccessRow ws={ws} needs="files" />
        <SourcePartRows source="notes" revision={ws.revision} />
      </SettingGroup>
      {config !== undefined && (
        <SettingGroup heading="Sidebar">
          <SettingRow name="Show Notes in the sidebar">
            <ToggleSwitch
              checked={config.placement === "sidebar"}
              onChange={(next) =>
                ws.saveSourceConfig("notes", { placement: next ? "sidebar" : "search" })
              }
              label="Show Notes in the sidebar"
            />
          </SettingRow>
        </SettingGroup>
      )}
    </>
  );
}
