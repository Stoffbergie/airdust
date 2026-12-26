import { useCallback, useRef, useState } from "react";

interface AskedValue<T> {
  readonly number: number;
  readonly value: Partial<T>;
}

/**
 * Holds what a person asked for by the id of the thing they changed, to show it before the answer
 * is in. `ask` returns what to call once the thing itself shows it, which does nothing when more
 * was asked since.
 */
export function useAskedValues<T>() {
  const [asked, setAsked] = useState<ReadonlyMap<string, AskedValue<T>>>(new Map());
  const count = useRef(0);
  const ask = useCallback((id: string, change: Partial<T>): (() => void) => {
    count.current += 1;
    const number = count.current;
    setAsked((prev) => {
      const value = { ...prev.get(id)?.value, ...change };
      return new Map(prev).set(id, { number, value });
    });
    return () =>
      setAsked((prev) => {
        if (prev.get(id)?.number !== number) return prev;
        return new Map([...prev].filter(([askedId]) => askedId !== id));
      });
  }, []);
  return { asked, ask };
}
