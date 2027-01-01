import { useLayoutEffect, useMemo, useRef } from "react";

type AnyFunction = (...args: ReadonlyArray<unknown>) => unknown;

const FUNCTION = "function";

/** Everything about a value but what its functions do. */
function describeShape(value: object): string {
  return JSON.stringify(value, (_key, part: unknown) =>
    typeof part === "function" ? FUNCTION : part,
  );
}

/**
 * Gives the same object for as long as its data is the same, so that what it is passed to is not
 * drawn again. Its functions always call the newest ones, and are only for events.
 */
export function useSteady<Value extends object>(value: Value): Value {
  const newest = useRef(value);
  useLayoutEffect(() => {
    newest.current = value;
  });
  const shape = describeShape(value);
  return useMemo(() => {
    const steady = Object.entries(JSON.parse(shape) as Value).map(([name, part]) => {
      if (part !== FUNCTION) return [name, part];
      const callNewest: AnyFunction = (...args) =>
        (newest.current as Record<string, AnyFunction>)[name]?.(...args);
      return [name, callNewest];
    });
    return Object.fromEntries(steady) as Value;
  }, [shape]);
}
