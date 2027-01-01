import type { MacAppState } from "@airdust/contracts";

import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SettingGroup, SettingRow } from "../../ui/setting-row.tsx";
import { useOptimisticToggle } from "../settings/useOptimisticToggle.ts";

/** Whether an app Airdust reads from is in the Dock, or runs in the background. */
export function ShowAppInDockRow(props: {
  readonly appName: string;
  readonly state: MacAppState;
  readonly revision: number;
  /** What the app does while it is out of sight. */
  readonly hiddenDetail: string;
  readonly closedDetail: string;
  readonly onToggle: (isShown: boolean) => Promise<boolean>;
}) {
  const { appName, state } = props;
  const name = `Show ${appName} in the Dock`;
  const { checked, toggle } = useOptimisticToggle({
    key: appName,
    value: state === "shown",
    revision: props.revision,
    onToggle: props.onToggle,
  });
  return (
    <SettingGroup heading={`The ${appName} app`}>
      <SettingRow
        name={name}
        note={state === "closed" ? "Closed" : undefined}
        detail={state === "closed" ? props.closedDetail : props.hiddenDetail}
      >
        <ToggleSwitch checked={checked} onChange={toggle} label={name} />
      </SettingRow>
    </SettingGroup>
  );
}
