import { toast } from "@ui-sdk/react/toast";
import { useEffect, useRef, useState } from "react";

import { openDesktopSystemSettings } from "../../lib/desktopHost.ts";
import { FirstRunCopy } from "./FirstRunCopy.tsx";
import { SettingsHint } from "./SettingsHint.tsx";
import { SkyButton } from "./SkyButton.tsx";

const MANUAL_SETTINGS_NOTE =
  "Open System Settings → Privacy & Security → Full Disk Access and switch Airdust on.";

/** Asks for the one switch in System Settings that lets Airdust read this Mac. */
export function FirstRunMac(props: {
  readonly onOpen: (didLeave: boolean) => void;
  readonly onSkip: () => void;
}) {
  const [isOpening, setIsOpening] = useState(false);
  const [didFailOpen, setDidFailOpen] = useState(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleOpen = async () => {
    setIsOpening(true);
    let didBlur = false;
    const handleBlur = () => {
      didBlur = true;
    };
    window.addEventListener("blur", handleBlur, { once: true });
    try {
      const opened = await openDesktopSystemSettings("full-disk-access");
      if (!isMountedRef.current) return;
      if (opened) props.onOpen(didBlur || !document.hasFocus());
      else {
        setDidFailOpen(true);
        toast(MANUAL_SETTINGS_NOTE);
      }
    } catch {
      if (!isMountedRef.current) return;
      setDidFailOpen(true);
      toast(MANUAL_SETTINGS_NOTE);
    } finally {
      window.removeEventListener("blur", handleBlur);
      if (isMountedRef.current) setIsOpening(false);
    }
  };

  return (
    <div className="first-run-split">
      <FirstRunCopy
        title="Let Airdust read your Mac."
        subtitle="One switch, and nothing leaves this Mac."
      >
        <SkyButton isMain isDisabled={isOpening} onClick={() => void handleOpen()}>
          Open System Settings
        </SkyButton>
        {didFailOpen && (
          <SkyButton isQuiet isDisabled={isOpening} onClick={() => props.onOpen(true)}>
            Check access
          </SkyButton>
        )}
        <SkyButton isQuiet isDisabled={isOpening} onClick={props.onSkip}>
          Not now
        </SkyButton>
      </FirstRunCopy>
      <div className="first-run-hint first-run-enter">
        <SettingsHint isOn={false} />
      </div>
    </div>
  );
}
