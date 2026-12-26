import type { SafetySwitches } from "@airdust/contracts";

import { ToggleSwitch } from "./ui/toggle-switch.tsx";

const SAFETY_SWITCHES: ReadonlyArray<{
  readonly name: keyof SafetySwitches;
  readonly title: string;
  readonly description: string;
}> = [
  {
    name: "allowCalendarChanges",
    title: "Change Apple Calendar",
    description: "Add, edit and delete events",
  },
  {
    name: "allowReminderChanges",
    title: "Change Apple Reminders",
    description: "Tick off, move and delete reminders",
  },
  {
    name: "allowMailChanges",
    title: "Change Apple Mail",
    description: "Archive, delete and flag mail, and mark it read or unread",
  },
  {
    name: "allowChatReadMarks",
    title: "Mark chats read in Teams & Slack",
    description: "Tell Teams and Slack which chats you have read here",
  },
  {
    name: "allowSend",
    title: "Allow outbound sending",
    description: "Deliver approved replies, drafts, and outbound mail via Apple Mail",
  },
];

interface SettingsSafetySectionProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly safety: SafetySwitches;
  readonly onChangeSafetyMode: (patch: Partial<SafetySwitches>) => Promise<boolean>;
}

/** One switch for each thing Airdust may do outside itself (turning one on asks for confirmation). */
export function SettingsSafetySection(props: SettingsSafetySectionProps) {
  const isFixtures = props.daemonMode === "local-fixtures";
  return (
    <>
      <div className="mt-4 mb-1.5 text-[12px] font-semibold text-ink-muted">Safety</div>
      <div className="divide-y divide-hairline border-t border-hairline">
        {SAFETY_SWITCHES.map(({ name, title, description }) => (
          <div key={name} className="flex items-center justify-between gap-4 py-2.5">
            <div>
              <div className="text-[13.5px] font-medium text-ink">{title}</div>
              <div className="text-[12px] text-ink-muted">
                {isFixtures ? "Disabled in local-fixtures mode" : description}
              </div>
            </div>
            <ToggleSwitch
              checked={props.safety[name]}
              disabled={isFixtures}
              onChange={(next) => void props.onChangeSafetyMode({ [name]: next })}
              label={title}
            />
          </div>
        ))}
      </div>
    </>
  );
}
