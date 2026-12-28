import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import { APPEARANCES, INBOX_LINES } from "../lib/look.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import type { AppIconTheme } from "../lib/workspaceTypes.ts";
import { ThemePicker } from "./ThemePicker.tsx";
import { AppIconTile } from "./ui/app-icon-tile.tsx";
import { SegmentedTabs } from "./ui/segmented-tabs.tsx";
import { SettingRow } from "./ui/setting-row.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";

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
      className="-mr-1.5 flex gap-1 py-2"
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
      <div className="border-b border-hairline pb-[18px]">
        <ThemePicker value={ws.look.theme} onChange={(theme) => ws.setLook({ theme })} />
      </div>
      <SettingRow name="Light or dark">
        <SegmentedTabs
          ariaLabel="Light or dark"
          value={ws.look.appearance}
          options={APPEARANCES}
          onChange={(appearance) => ws.setLook({ appearance })}
        />
      </SettingRow>
      <SettingRow name="Inbox list">
        <SegmentedTabs
          ariaLabel="Inbox list"
          value={ws.look.inboxLines}
          options={INBOX_LINES}
          onChange={(inboxLines) => ws.setLook({ inboxLines })}
        />
      </SettingRow>
      <SettingRow name="App icon">
        <AppIconChoice value={ws.appIcon} onChange={ws.setAppIcon} />
      </SettingRow>
    </SettingsPageFrame>
  );
}
