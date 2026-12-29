import { Check } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isDesktopHost, relaunchDesktopApp } from "../../lib/desktopHost.ts";
import { FirstRunButton } from "./FirstRunButton.tsx";
import { FirstRunCopy } from "./FirstRunCopy.tsx";
import { SettingsHint } from "./SettingsHint.tsx";

const CHECK_EVERY_MS = 2_500;
const SHOW_DONE_MS = 1_600;

/** Whether the person came back to Airdust while it still cannot read the Mac. */
function useCameBack(initialHasLeft: boolean): boolean {
  const [hasLeft, setHasLeft] = useState(() => initialHasLeft || !document.hasFocus());
  const [cameBack, setCameBack] = useState(() => initialHasLeft && document.hasFocus());
  useEffect(() => {
    const handleBlur = () => setHasLeft(true);
    const handleFocus = () => {
      if (hasLeft) setCameBack(true);
    };
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    return () => {
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
    };
  }, [hasLeft]);
  return cameBack;
}

interface FirstRunSwitchProps {
  readonly canRead: boolean;
  readonly initialHasLeft?: boolean | undefined;
  readonly isRestarting?: boolean | undefined;
  readonly onRestartChange?: ((restarting: boolean) => void) | undefined;
  readonly onCheck: () => Promise<void>;
  readonly onDone: () => void;
  readonly onSkip: () => void;
}

/** Waits for that switch and goes on by itself. macOS can hold it back until Airdust restarts. */
export function FirstRunSwitch({
  canRead,
  initialHasLeft = false,
  isRestarting = false,
  onRestartChange,
  onCheck,
  onDone,
  onSkip,
}: FirstRunSwitchProps) {
  const needsRestart = useCameBack(initialHasLeft) && isDesktopHost();
  const isMountedRef = useRef(true);
  const check = useEffectEvent(() => void onCheck());
  const finish = useEffectEvent(onDone);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (canRead || isRestarting) return;
    const timer = window.setInterval(() => check(), CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [canRead, isRestarting]);
  useEffect(() => {
    if (!canRead || isRestarting) return;
    const timer = window.setTimeout(() => finish(), SHOW_DONE_MS);
    return () => window.clearTimeout(timer);
  }, [canRead, isRestarting]);

  const handleRestart = async () => {
    if (isRestarting) return;
    onRestartChange?.(true);
    try {
      const launched = await relaunchDesktopApp();
      if (!launched && isMountedRef.current) onRestartChange?.(false);
    } catch {
      if (isMountedRef.current) onRestartChange?.(false);
    }
  };

  return (
    <div className="first-run-split">
      <FirstRunCopy
        title="Turn on the switch."
        subtitle="Turn on Airdust in System Settings → Privacy & Security → Full Disk Access. Airdust carries on by itself once it’s on."
      >
        <p role="status" className="first-run-waiting first-run-enter">
          {canRead ? (
            <>
              <span className="is-done">
                <Check size={15} strokeWidth={3} aria-hidden="true" />
              </span>
              Airdust can read your Mac
            </>
          ) : (
            <>
              <i />
              Waiting for System Settings
            </>
          )}
        </p>
        {!canRead && needsRestart && (
          <FirstRunButton isQuiet isDisabled={isRestarting} onClick={() => void handleRestart()}>
            It’s on, restart Airdust
          </FirstRunButton>
        )}
        {!canRead && (
          <FirstRunButton isQuiet isDisabled={isRestarting} onClick={onSkip}>
            Not now
          </FirstRunButton>
        )}
      </FirstRunCopy>
      <div className="first-run-hint">
        <SettingsHint isOn={canRead} />
      </div>
    </div>
  );
}
