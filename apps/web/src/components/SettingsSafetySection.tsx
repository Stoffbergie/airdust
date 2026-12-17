import { ToggleSwitch } from "./ui/toggle-switch.tsx";

interface SettingsSafetySectionProps {
  readonly daemonMode: "live" | "local-fixtures";
  readonly allowSend: boolean;
  readonly allowWriteback: boolean;
  readonly onChangeSafetyMode: (patch: {
    readonly allowSend?: boolean | undefined;
    readonly allowWriteback?: boolean | undefined;
  }) => Promise<boolean>;
}

/** Safety policy controls for native writeback and outbound sending (Touch ID required to enable). */
export function SettingsSafetySection(props: SettingsSafetySectionProps) {
  const isFixtures = props.daemonMode === "local-fixtures";
  return (
    <>
      <div className="mt-4 mb-1.5 text-[12px] font-semibold text-ink-muted">Safety & writeback</div>
      <div className="border-t border-hairline">
        <div className="flex items-center justify-between gap-4 border-b border-hairline py-2.5">
          <div>
            <div className="text-[13.5px] font-medium text-ink">
              Native Mail & Calendar writeback
            </div>
            <div className="text-[12px] text-ink-muted">
              {isFixtures
                ? "Disabled in local-fixtures mode"
                : "Mirror archive, delete, read, flag, and calendar edits to Apple Mail & Calendar"}
            </div>
          </div>
          <ToggleSwitch
            checked={props.allowWriteback}
            disabled={isFixtures}
            onChange={(next) => void props.onChangeSafetyMode({ allowWriteback: next })}
            label="Native Mail & Calendar writeback"
          />
        </div>
        <div className="flex items-center justify-between gap-4 py-2.5">
          <div>
            <div className="text-[13.5px] font-medium text-ink">Allow outbound sending</div>
            <div className="text-[12px] text-ink-muted">
              {isFixtures
                ? "Disabled in local-fixtures mode"
                : "Deliver approved replies, drafts, and outbound mail via Apple Mail"}
            </div>
          </div>
          <ToggleSwitch
            checked={props.allowSend}
            disabled={isFixtures}
            onChange={(next) => void props.onChangeSafetyMode({ allowSend: next })}
            label="Allow outbound sending"
          />
        </div>
      </div>
    </>
  );
}
