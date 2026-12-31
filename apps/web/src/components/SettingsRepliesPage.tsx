import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { SafetySwitchRow } from "./SafetySwitchRow.tsx";
import { SuggestedRepliesSetting } from "./SuggestedRepliesSetting.tsx";
import { SettingGroup } from "./ui/setting-row.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";
import { UndoTimesSetting } from "./UndoTimesSetting.tsx";

/** What others get from the person, and who writes the replies that wait in a chat. */
export function SettingsRepliesPage({
  ws,
}: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
}) {
  return (
    <SettingsPageFrame title="Replies">
      <SettingGroup heading="What others get from you">
        <SafetySwitchRow ws={ws} permission="allowSend" />
      </SettingGroup>
      <UndoTimesSetting />
      <SuggestedRepliesSetting />
    </SettingsPageFrame>
  );
}
