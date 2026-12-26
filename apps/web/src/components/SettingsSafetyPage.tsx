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
import { ActionButton } from "./ui/action-button.tsx";
import { SettingGroup, SettingRow } from "./ui/setting-row.tsx";
import { SettingsPageFrame } from "./ui/settings-page-frame.tsx";
import { SourceBrandIcon } from "./ui/source-brand-icon.tsx";

function AccessRow(props: {
  readonly name: string;
  readonly note?: string | undefined;
  readonly icon: ReactNode;
  readonly isAllowed: boolean;
  readonly canAsk?: boolean | undefined;
  readonly onAsk?: (() => void) | undefined;
  readonly target: "full-disk-access" | "calendars";
}) {
  return (
    <SettingRow name={props.name} note={props.note} icon={props.icon}>
      <div className="flex shrink-0 items-center gap-2.5">
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[13.5px] text-ink-muted">
          {props.isAllowed && (
            <Check size={15} strokeWidth={2.6} aria-hidden="true" className="text-ok" />
          )}
          {props.isAllowed ? "Allowed" : "Not allowed"}
        </span>
        {!props.isAllowed && props.canAsk === true && props.onAsk !== undefined && (
          <ActionButton tone="soft" size="sm" onClick={props.onAsk}>
            Allow
          </ActionButton>
        )}
        {!props.isAllowed && props.canAsk !== true && (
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
  return (
    <SettingsPageFrame title="Safety">
      <SettingGroup heading="Airdust can see">
        <AccessRow
          name="Mail, Notes and Reminders"
          note="Full Disk Access"
          icon={<HardDrive size={18} strokeWidth={1.6} aria-hidden="true" />}
          isAllowed={canReadFiles}
          target="full-disk-access"
        />
        <AccessRow
          name="Calendars"
          icon={<SourceBrandIcon kind="calendar" size={20} />}
          isAllowed={canReadCalendars}
          canAsk={canAskForCalendars}
          onAsk={() => void ws.askForCalendarAccess()}
          target="calendars"
        />
        {canReadFiles && canReadCalendars && (
          <SettingRow name="Change these on your Mac">
            <ActionButton
              tone="soft"
              onClick={() => void openDesktopSystemSettings("full-disk-access")}
            >
              Open System Settings
            </ActionButton>
          </SettingRow>
        )}
        {!canReadFiles && isDesktopHost() && (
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
    </SettingsPageFrame>
  );
}
