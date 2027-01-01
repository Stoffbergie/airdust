import type { SafetySwitches } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SourceBrandIcon } from "../../ui/icons/source-brand-icon.tsx";
import { SettingGroup } from "../../ui/setting-row.tsx";
import { SettingsPageFrame } from "../../ui/settings-page-frame.tsx";
import type { useAirdustWorkspace } from "../../workspace/useAirdustWorkspace.ts";
import type { ConfiguredSourceId } from "../../workspace/workspaceTypes.ts";
import { cancelChatSignInSource } from "../accounts/connect/useChatSignIn.ts";
import { setSourceOn } from "../accounts/sourceSettings.ts";
import { SafetySwitchRow } from "../outbox/SafetySwitchRow.tsx";
import { SettingsCalendarRows } from "./SettingsCalendarRows.tsx";
import { SettingsChatRows } from "./SettingsChatRows.tsx";
import { SettingsMailRows } from "./SettingsMailRows.tsx";
import { SettingsNotesRows } from "./SettingsNotesRows.tsx";
import { SettingsRemindersRows } from "./SettingsRemindersRows.tsx";
import { useOptimisticToggle } from "./useOptimisticToggle.ts";

type Workspace = ReturnType<typeof useAirdustWorkspace>;

const CHANGE_PERMISSIONS: Partial<Record<ConfiguredSourceId, keyof SafetySwitches>> = {
  mail: "allowMailChanges",
  calendar: "allowCalendarChanges",
  reminders: "allowReminderChanges",
};

function SourceRows({
  ws,
  source,
}: {
  readonly ws: Workspace;
  readonly source: ConfiguredSourceId;
}) {
  switch (source) {
    case "mail":
      return <SettingsMailRows ws={ws} />;
    case "calendar":
      return <SettingsCalendarRows ws={ws} />;
    case "notes":
      return <SettingsNotesRows ws={ws} />;
    case "reminders":
      return <SettingsRemindersRows ws={ws} />;
    case "teams":
    case "slack":
    case "whatsapp":
      return <SettingsChatRows ws={ws} source={source} />;
  }
}

/**
 * One app: what of it Airdust reads, with a switch for all of it beside its name. What Airdust may
 * change stays within reach while the app is off, so that can be taken back at any time.
 */
export function SettingsSourcePage(props: {
  readonly ws: Workspace;
  readonly source: ConfiguredSourceId;
}) {
  const { ws, source } = props;
  const summary = ws.sources.find((entry) => entry.id === source);
  const state = summary?.state ?? "on";
  const name = summary?.name ?? "";
  const changePermission = CHANGE_PERMISSIONS[source];
  const { checked: isOn, toggle: toggleSource } = useOptimisticToggle({
    key: source,
    value: state === "on",
    revision: ws.revision,
    onToggle: (next) => {
      if (!next && isChatSource(source)) {
        cancelChatSignInSource(source);
      }
      return setSourceOn(source, next);
    },
  });
  const isLocked =
    state !== "signed_out" &&
    !isOn &&
    (state === "on" || ws.sourceConfigs?.[source].isOff === true);
  const isKeychainLocked = ws.accounts.some(
    (account) =>
      account.source === source && account.enabled && account.freshness === "permission_required",
  );
  const isSaidInRow =
    (source === "teams" || source === "slack") &&
    summary?.freshness === "reconnect_required" &&
    !isKeychainLocked;
  return (
    <SettingsPageFrame
      title={name}
      lead={<SourceBrandIcon kind={source} size={26} />}
      action={
        state !== "signed_out" && (
          <ToggleSwitch checked={isOn} onChange={toggleSource} label={`Use ${name}`} />
        )
      }
    >
      {summary?.notice !== undefined && !isSaidInRow && (
        <p className="pb-5 text-[13.5px] leading-5 text-ink-muted">{summary.notice}</p>
      )}
      <div inert={isLocked} className={isLocked ? "airdust-source-off" : ""}>
        <SourceRows ws={ws} source={source} />
      </div>
      {changePermission !== undefined && (
        <div className="pt-[26px]">
          <SettingGroup heading="Airdust can change">
            <SafetySwitchRow ws={ws} permission={changePermission} />
          </SettingGroup>
        </div>
      )}
    </SettingsPageFrame>
  );
}
