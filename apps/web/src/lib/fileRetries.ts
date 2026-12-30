// @effect-diagnostics globalFetch:off
import { useCallback, useEffect, useRef, useState } from "react";

import { onBackOnline } from "./usePictureFailure.ts";

const RETRY_AFTER_MS = [1000, 5000, 20_000];
const LATER_RETRY_MS = 60_000;
/** What the daemon answers for a file that is empty or not there, or that no window can show. */
const REFUSED = new Set([403, 404, 415, 416]);

/** Whether a file cannot be shown for good. One that can be read gets a second try first. */
async function isUnshowable(src: string, isSecondTry: boolean): Promise<boolean> {
  try {
    const res = await fetch(src, { headers: { range: "bytes=0-0" } });
    await res.body?.cancel();
    return REFUSED.has(res.status) || (res.ok && isSecondTry);
  } catch {
    return false;
  }
}

/** Reads a picture or video again when that failed just now, and gives up when it never works. */
export function useFileRetries(src: string, onGiveUp: (() => void) | undefined) {
  const [tries, setTries] = useState(0);
  const hasFailed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const tryAgain = useCallback(() => {
    window.clearTimeout(timer.current);
    if (hasFailed.current) setTries((count) => count + 1);
    hasFailed.current = false;
  }, []);

  useEffect(() => {
    const stop = onBackOnline(tryAgain);
    return () => {
      stop();
      window.clearTimeout(timer.current);
    };
  }, [tryAgain]);

  const onError = async () => {
    hasFailed.current = true;
    if (await isUnshowable(src, tries > 0)) return onGiveUp?.();
    timer.current = window.setTimeout(tryAgain, RETRY_AFTER_MS[tries] ?? LATER_RETRY_MS);
  };
  return { tries, onError: () => void onError() };
}
