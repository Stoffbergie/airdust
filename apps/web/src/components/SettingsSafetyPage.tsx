import { Check, HardDrive } from "lucide-react";
import type { ReactNode } from "react";

import {
  isDesktopHost,
  openDesktopSystemSettings,
  relaunchDesktopApp,
} from "../lib/desktopHost.ts";
import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { usePermissionChecks } from "../lib/usePermissionChecks.ts";
import { SafetySwitchRow } from "./SafetySwitchRow.tsx";
import { SuggestedRepliesSetting } from "./SuggestedRepliesSetting.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function AccessRow(props: {
  readonly name: string;
  readonly note?: string | undefined;
  readonly icon: ReactNode;
  readonly isAllowed: boolean;
  readonly isSample: boolean;
  readonly canAsk?: boolean | undefined;
  readonly onAsk?: (() => void) | undefined;
  readonly target: "full-disk-access" | "calendars";
}) {
  const showAllowed = !props.isSample && props.isAllowed;
  let statusText = "Not allowed";
  if (props.isSample) statusText = "Not needed with sample data";
  else if (props.isAllowed) statusText = "Allowed";
  return (
    <SettingRow name={props.name} note={props.note} icon={props.icon}>
      <div className="flex shrink-0 items-center gap-2.5">
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[13.5px] text-ink-muted">
          {showAllowed && (
            <Check size={15} strokeWidth={2.6} aria-hidden="true" className="text-ok" />
          )}
          {statusText}
        </span>
        {!props.isSample &&
          !props.isAllowed &&
          props.canAsk === true &&
          props.onAsk !== undefined && (
            <ActionButton tone="soft" size="sm" onClick={props.onAsk}>
              Allow
            </ActionButton>
          )}
        {!props.isSample && !props.isAllowed && props.canAsk !== true && (
          <ActionButton
            tone="soft"
            size="sm"
            aria-label={`Open System Settings for ${props.name}`}
            onClick={() => void openDesktopSystemSettings(props.target)}
          >
            Open System Settings
          </ActionButton>
        )}
      </div>
    </SettingRow>
  );
}

/** What macOS lets Airdust see, and what Airdust may do outside itself. */
export function SettingsSafetyPage({
  ws,
}: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
}) {
  const { canReadFiles, canReadCalendars, canAskForCalendars } = usePermissionChecks(ws);
  const isSample = ws.daemonMode === "local-fixtures";
  return (
    <SettingsPageFrame title="Safety">
      <SettingGroup heading="Airdust can see">
        <AccessRow
          name="Mail, Notes and Reminders"
          note="Full Disk Access"
          icon={<HardDrive size={18} strokeWidth={1.6} aria-hidden="true" />}
          isAllowed={canReadFiles}
          isSample={isSample}
          target="full-disk-access"
        />
        <AccessRow
          name="Calendars"
          icon={<SourceBrandIcon kind="calendar" size={20} />}
          isAllowed={canReadCalendars}
          isSample={isSample}
          canAsk={canAskForCalendars}
          onAsk={() => void ws.askForCalendarAccess()}
          target="calendars"
        />
        {!isSample && canReadFiles && canReadCalendars && (
          <SettingRow name="Change these on your Mac">
            <ActionButton
              tone="soft"
              onClick={() => void openDesktopSystemSettings("full-disk-access")}
            >
              Open System Settings
            </ActionButton>
          </SettingRow>
        )}
        {!isSample && !canReadFiles && isDesktopHost() && (
          <SettingRow name="Full Disk Access starts after a restart">
            <ActionButton tone="soft" onClick={() => void relaunchDesktopApp()}>
              Quit and reopen
            </ActionButton>
          </SettingRow>
        )}
      </SettingGroup>
      <SettingGroup heading="Airdust can do">
        <SafetySwitchRow ws={ws} permission="allowMailChanges" />
        <SafetySwitchRow ws={ws} permission="allowCalendarChanges" />
        <SafetySwitchRow ws={ws} permission="allowReminderChanges" />
        <SafetySwitchRow ws={ws} permission="allowChatReadMarks" />
        <SafetySwitchRow ws={ws} permission="allowSend" />
      </SettingGroup>
      <SuggestedRepliesSetting />
    </SettingsPageFrame>
  );
}
