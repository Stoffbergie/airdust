// @effect-diagnostics globalTimers:off
import { useEffect, useRef, useState } from "react";

const SHOWN_FOR_MS = 1_400;

type CopyResult = "copied" | "failed";

const RESULT_LABELS = { copied: "Copied", failed: "Could not copy" } as const;

/** Copies this text, and says for a moment how that went where it was pressed. */
export function useCopied(text: string) {
  const [shown, setShown] = useState<{ readonly text: string; readonly result: CopyResult }>();
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const show = (result: CopyResult) => {
    clearTimeout(timerRef.current);
    setShown({ text, result });
    timerRef.current = setTimeout(() => setShown(undefined), SHOWN_FOR_MS);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      show("copied");
    } catch {
      show("failed");
    }
  };
  const result = shown?.text === text ? shown.result : undefined;
  return {
    copy,
    result,
    resultLabel: result === undefined ? undefined : RESULT_LABELS[result],
  };
}
