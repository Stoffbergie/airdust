import { SettingGroup } from "../../ui/setting-row.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import { SafetySwitchRow } from "../outbox/SafetySwitchRow.tsx";
import { SuggestedRepliesSetting } from "../writing/SuggestedRepliesSetting.tsx";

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
      <SuggestedRepliesSetting />
    </SettingsPageFrame>
  );
}
