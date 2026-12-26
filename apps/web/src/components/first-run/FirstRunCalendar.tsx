import { useEffect, useRef, useState } from "react";

import { CalendarHint } from "./CalendarHint.tsx";
import { FirstRunCopy } from "./FirstRunCopy.tsx";
import { SkyButton } from "./SkyButton.tsx";

interface FirstRunCalendarProps {
  readonly nowMs: number;
  readonly onAsk: () => Promise<boolean>;
  readonly onContinue: () => void;
}

/** Explains the calendar before macOS asks about it, which only happens on the click here. */
export function FirstRunCalendar({ nowMs, onAsk, onContinue }: FirstRunCalendarProps) {
  const [isAsking, setIsAsking] = useState(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const handleAllow = async () => {
    setIsAsking(true);
    const completed = await onAsk();
    if (!isMountedRef.current) return;
    setIsAsking(false);
    if (completed) onContinue();
  };
  return (
    <div className="first-run-split">
      <FirstRunCopy title="And your calendar." subtitle="So you see clashes before you say yes.">
        <SkyButton isMain isDisabled={isAsking} onClick={() => void handleAllow()}>
          Allow calendar
        </SkyButton>
        <SkyButton isQuiet isDisabled={isAsking} onClick={onContinue}>
          Not now
        </SkyButton>
      </FirstRunCopy>
      <div className="first-run-hint first-run-enter">
        <CalendarHint nowMs={nowMs} />
      </div>
    </div>
  );
}
