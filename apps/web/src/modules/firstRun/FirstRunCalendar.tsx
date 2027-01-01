import { useEffect, useRef, useState } from "react";

import { setSourceOn } from "../accounts/sourceSettings.ts";
import { CalendarHint } from "./CalendarHint.tsx";
import { FirstRunButton } from "./FirstRunButton.tsx";
import { FirstRunCopy } from "./FirstRunCopy.tsx";

interface FirstRunCalendarProps {
  readonly nowMs: number;
  readonly onBusyChange?: ((busy: boolean) => void) | undefined;
  readonly onAsk: () => Promise<boolean>;
  readonly onContinue: () => void;
}

/** Explains the calendar before macOS asks about it, which only happens on the click here. */
export function FirstRunCalendar({
  nowMs,
  onBusyChange,
  onAsk,
  onContinue,
}: FirstRunCalendarProps) {
  const [isBusy, setIsBusy] = useState(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      onBusyChange?.(false);
    };
  }, [onBusyChange]);

  const setBusy = (next: boolean) => {
    setIsBusy(next);
    onBusyChange?.(next);
  };

  const handleAllow = async () => {
    setBusy(true);
    try {
      const completed = await onAsk();
      if (isMountedRef.current && completed) onContinue();
    } finally {
      if (isMountedRef.current) setBusy(false);
    }
  };
  const handleSkip = async () => {
    setBusy(true);
    try {
      const saved = await setSourceOn("calendar", false);
      if (isMountedRef.current && saved) onContinue();
    } finally {
      if (isMountedRef.current) setBusy(false);
    }
  };
  return (
    <div className="first-run-split">
      <FirstRunCopy title="And your calendar." subtitle="So you see clashes before you say yes.">
        <FirstRunButton isMain isDisabled={isBusy} onClick={() => void handleAllow()}>
          Allow calendar
        </FirstRunButton>
        <FirstRunButton isQuiet isDisabled={isBusy} onClick={() => void handleSkip()}>
          Not now
        </FirstRunButton>
      </FirstRunCopy>
      <div className="first-run-hint first-run-enter">
        <CalendarHint nowMs={nowMs} />
      </div>
    </div>
  );
}
