import { useCallback, useLayoutEffect, useRef } from "react";

/** Keeps one function for all renders that does what the newest one does, for rows that are `memo`. */
export function useSteadyCallback<Args extends ReadonlyArray<unknown>>(
  callback: (...args: Args) => void,
): (...args: Args) => void {
  const newest = useRef(callback);
  useLayoutEffect(() => {
    newest.current = callback;
  }, [callback]);
  return useCallback((...args: Args) => newest.current(...args), []);
}
