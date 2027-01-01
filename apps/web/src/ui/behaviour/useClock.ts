// @effect-diagnostics globalDate:off globalTimers:off
import { useEffect, useState } from "react";

const MINUTE_MS = 60_000;
const CHECK_EVERY_MS = 5_000;

/** The time now, and the zone that dates are read in. */
export interface Clock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

function readMinute(): number {
  return Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
}

/** The minute it is now, which changes by itself. Sample data stands still at `fixedNowMs`. */
export function useClock(fixedNowMs: number | undefined): Clock {
  const [nowMs, setNowMs] = useState(readMinute);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(readMinute()), CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  return { nowMs: fixedNowMs ?? nowMs, useUtc: fixedNowMs !== undefined };
}
