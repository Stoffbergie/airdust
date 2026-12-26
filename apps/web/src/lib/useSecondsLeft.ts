// @effect-diagnostics globalDate:off globalTimers:off
import { useCallback, useSyncExternalStore } from "react";

const SECOND_MS = 1_000;

function readTimeLeft(moment: number): number {
  return Math.max(0, moment - Date.now());
}

/** Counts the seconds down to a moment. They are not known when the moment is not. */
export function useSecondsLeft(moment: number | undefined): number | undefined {
  const watchClock = useCallback(
    (onSecond: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waitForNextSecond = () => {
        const left = moment === undefined ? 0 : readTimeLeft(moment);
        if (left === 0) return;
        timer = setTimeout(
          () => {
            onSecond();
            waitForNextSecond();
          },
          left % SECOND_MS || SECOND_MS,
        );
      };
      waitForNextSecond();
      return () => clearTimeout(timer);
    },
    [moment],
  );
  return useSyncExternalStore(watchClock, () =>
    moment === undefined ? undefined : Math.ceil(readTimeLeft(moment) / SECOND_MS),
  );
}
