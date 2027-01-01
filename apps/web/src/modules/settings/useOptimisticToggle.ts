import { useEffect, useRef, useState } from "react";

interface PendingToggle {
  readonly key: string;
  readonly value: boolean;
  readonly seq: number;
  readonly settledAtRev?: number;
}

/**
 * Keeps a switch at its newest clicked value while saves are in flight, so rapid toggles alternate
 * cleanly instead of repeating the same request before the snapshot catches up.
 */
export function useOptimisticToggle(options: {
  readonly key: string;
  readonly value: boolean;
  readonly revision: number;
  readonly onToggle: (next: boolean) => Promise<boolean>;
}) {
  const { key, value, revision, onToggle } = options;
  const [pending, setPending] = useState<PendingToggle>();
  const seqRef = useRef(0);
  const revRef = useRef(revision);
  useEffect(() => {
    revRef.current = revision;
  }, [revision]);

  const isPendingActive =
    pending !== undefined &&
    pending.key === key &&
    (pending.settledAtRev === undefined ||
      (revision <= pending.settledAtRev && value !== pending.value));
  const checked = isPendingActive ? pending.value : value;

  const toggle = (next: boolean) => {
    const seq = ++seqRef.current;
    setPending({ key, value: next, seq });
    void onToggle(next).then((ok) => {
      setPending((current) => {
        if (current?.seq !== seq) return current;
        return ok ? { ...current, settledAtRev: revRef.current } : undefined;
      });
    });
  };

  return { checked, toggle };
}
