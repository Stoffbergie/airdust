import { useEffect, useRef, useState } from "react";

import { openDesktopSystemSettings } from "../../window/desktopHost.ts";
import { FirstRunButton } from "./FirstRunButton.tsx";
import { FirstRunCopy } from "./FirstRunCopy.tsx";
import { SettingsHint } from "./SettingsHint.tsx";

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
      else setDidFailOpen(true);
    } catch {
      if (!isMountedRef.current) return;
      setDidFailOpen(true);
    } finally {
      window.removeEventListener("blur", handleBlur);
      if (isMountedRef.current) setIsOpening(false);
    }
  };

  return (
    <div className="first-run-split">
      <FirstRunCopy
        title="Let Airdust read your Mac."
        subtitle={didFailOpen ? MANUAL_SETTINGS_NOTE : "One switch, and nothing leaves this Mac."}
      >
        <FirstRunButton isMain isDisabled={isOpening} onClick={() => void handleOpen()}>
          Open System Settings
        </FirstRunButton>
        {didFailOpen && (
          <FirstRunButton isQuiet isDisabled={isOpening} onClick={() => props.onOpen(true)}>
            Check access
          </FirstRunButton>
        )}
        <FirstRunButton isQuiet isDisabled={isOpening} onClick={props.onSkip}>
          Not now
        </FirstRunButton>
      </FirstRunCopy>
      <div className="first-run-hint first-run-enter">
        <SettingsHint isOn={false} />
      </div>
    </div>
  );
}
