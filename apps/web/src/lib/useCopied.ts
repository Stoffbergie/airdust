// @effect-diagnostics globalTimers:off
import { useEffect, useRef, useState } from "react";

const SHOWN_FOR_MS = 1_400;

type CopyResult = "copied" | "failed";

const RESULT_LABELS = { copied: "Copied", failed: "Could not copy" } as const;

/** Copies text, and says for a moment how that went where it was pressed. */
export function useCopied() {
  const [result, setResult] = useState<CopyResult>();
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const show = (next: CopyResult) => {
    clearTimeout(timerRef.current);
    setResult(next);
    timerRef.current = setTimeout(() => setResult(undefined), SHOWN_FOR_MS);
  };
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => show("copied"),
      () => show("failed"),
    );
  return {
    copy,
    result,
    resultLabel: result === undefined ? undefined : RESULT_LABELS[result],
  };
}
