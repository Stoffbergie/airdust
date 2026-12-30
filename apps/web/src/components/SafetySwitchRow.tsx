import type { SafetySwitches } from "@airdust/contracts";

import type { useAirdustWorkspace } from "../lib/useAirdustWorkspace.ts";
import { SettingRow } from "./ui/setting-row.tsx";
import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const NAMES: Record<keyof SafetySwitches, string> = {
  allowMailChanges: "Archive, trash, flag, move and mark mail read or unread",
  allowCalendarChanges: "Add, edit, move and delete events",
  allowReminderChanges: "Tick off, move and delete reminders",
  allowChatReadMarks: "Read here, read everywhere",
  allowSend: "Send mail and chats",
};

const DETAILS: Record<keyof SafetySwitches, string> = {
  allowMailChanges: "When off, your mailbox is left as it is",
  allowCalendarChanges: "When off, Airdust only reads your calendars",
  allowReminderChanges: "When off, Airdust only reads your reminders",
  allowChatReadMarks:
    "Takes a chat off your phone too. In Teams and WhatsApp, others can see that you read it",
  allowSend: "When off, Airdust sends nothing for you",
};

/** One thing Airdust may do outside itself. Turning it on asks for your password or Touch ID. */
export function SafetySwitchRow(props: {
  readonly ws: ReturnType<typeof useAirdustWorkspace>;
  readonly permission: keyof SafetySwitches;
}) {
  const { ws, permission } = props;
  const isSample = ws.daemonMode === "local-fixtures";
  return (
    <SettingRow
      name={NAMES[permission]}
      note={isSample ? "Not with sample data" : undefined}
      detail={DETAILS[permission]}
    >
      <ToggleSwitch
        checked={ws.snapshot?.[permission] === true}
        disabled={isSample}
        onChange={(next) => void ws.setSafetyMode({ [permission]: next })}
        label={NAMES[permission]}
      />
    </SettingRow>
  );
}
