import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import { SegmentedTabs } from "../../ui/controls/segmented-tabs.tsx";
import { AppIconTile } from "../../ui/icons/app-icon-tile.tsx";
import { SettingGroup, SettingRow, SettingSection } from "../../ui/setting-row.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { AppIconTheme } from "../../workspace/workspaceTypes.ts";
import { InboxLinesPicker } from "../inbox/InboxLinesPicker.tsx";
import { APPEARANCES } from "./look.ts";
import { ThemePicker } from "./ThemePicker.tsx";

const APP_ICONS: ReadonlyArray<{ readonly id: AppIconTheme; readonly name: string }> = [
  { id: "cobalt", name: "Cobalt" },
  { id: "carbon", name: "Carbon" },
  { id: "stone", name: "Warm stone" },
];

function AppIconChoice(props: {
  readonly value: AppIconTheme;
  readonly onChange: (icon: AppIconTheme) => void;
}) {
  return (
    <RadioGroup
      aria-label="App icon"
      value={props.value}
      onValueChange={(next) => {
        if (next !== null) props.onChange(next);
      }}
      className="-mr-1.5 flex flex-wrap gap-1 py-2"
    >
      {APP_ICONS.map((icon) => (
        <Radio
          key={icon.id}
          value={icon.id}
          aria-label={icon.name}
          title={icon.name}
          className="flex cursor-pointer rounded-[13px] p-1.5 transition-colors hover:bg-soft data-[checked]:bg-soft-strong"
        >
          <AppIconTile theme={icon.id} />
        </Radio>
      ))}
    </RadioGroup>
  );
}

/** How Airdust looks: the theme, light or dark, the inbox and the icon in the Dock. */
export function SettingsLookPage({ ws }: { readonly ws: ReturnType<typeof useAirdustWorkspace> }) {
  return (
    <SettingsPageFrame title="Look">
      <SettingSection heading="Theme">
        <ThemePicker value={ws.look.theme} onChange={(theme) => ws.setLook({ theme })} />
      </SettingSection>
      <SettingGroup>
        <SettingRow name="Light or dark">
          <SegmentedTabs
            ariaLabel="Light or dark"
            value={ws.look.appearance}
            options={APPEARANCES}
            onChange={(appearance) => ws.setLook({ appearance })}
          />
        </SettingRow>
        <SettingRow name="App icon">
          <AppIconChoice value={ws.appIcon} onChange={ws.setAppIcon} />
        </SettingRow>
      </SettingGroup>
      <SettingSection heading="Chats list">
        <InboxLinesPicker
          value={ws.look.inboxLines}
          onChange={(inboxLines) => ws.setLook({ inboxLines })}
        />
      </SettingSection>
    </SettingsPageFrame>
  );
}
