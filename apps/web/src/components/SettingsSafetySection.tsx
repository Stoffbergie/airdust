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
    name: "allowWriteback",
    title: "Update Mail & chat apps",
    description: "Archive, delete, read and flag mail, and mark chats read in Teams & Slack",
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

/** One switch for each thing Airdust may do outside itself (turning one on asks for Touch ID). */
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
