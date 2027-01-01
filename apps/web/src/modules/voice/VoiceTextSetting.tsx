import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { ToggleSwitch } from "../../ui/controls/toggle-switch.tsx";
import { SettingRow } from "../../ui/setting-row.tsx";
import { showFailure } from "../../window/notices.ts";

const NAME = "Write out voice messages";

/** Whether voice messages are written out. Not there on a Mac that cannot do that. */
export function VoiceTextSetting() {
  const [isOn, setIsOn] = useState<boolean | null>(null);
  useEffect(() => {
    void callDaemonRpc<{ readonly isOn: boolean | null }>("voiceTexts.get")
      .then((view) => setIsOn(view.isOn))
      .catch(() => undefined);
  }, []);
  if (isOn === null) return null;
  const choose = (next: boolean) => {
    setIsOn(next);
    void callDaemonRpc("voiceTexts.choose", { isOn: next }).catch((err: unknown) => {
      setIsOn(isOn);
      showFailure(err, "Could not change this");
    });
  };
  return (
    <SettingRow name={NAME} detail="On this Mac, in the languages it is set to">
      <ToggleSwitch checked={isOn} onChange={choose} label={NAME} />
    </SettingRow>
  );
}
