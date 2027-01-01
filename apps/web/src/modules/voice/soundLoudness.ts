import { type RefObject, useEffect, useState } from "react";

import { watchNearView } from "../../ui/behaviour/nearView.ts";
import { measureSound } from "./soundMeasuring.ts";

const LONGEST_MS = 10 * 60_000;
const MAX_KEPT = 200;

const keptLoudness = new Map<string, ReadonlyArray<number>>();

function keepLoudness(url: string, loudness: ReadonlyArray<number>): void {
  keptLoudness.set(url, loudness);
  const [oldestUrl] = keptLoudness.keys();
  if (keptLoudness.size > MAX_KEPT && oldestUrl !== undefined) keptLoudness.delete(oldestUrl);
}

/**
 * How loud a sound is from start to end. When the app it is from does not say, it is measured once
 * `ref` comes near what is on screen and `canRead` says that this downloads nothing extra.
 */
export function useSoundLoudness(
  options: {
    readonly url: string;
    readonly known: ReadonlyArray<number> | undefined;
    readonly durationMs: number;
    readonly canRead: boolean;
  },
  ref: RefObject<Element | null>,
): ReadonlyArray<number> | undefined {
  const { url, known = [], durationMs, canRead } = options;
  const [measured, setMeasured] = useState(() => keptLoudness.get(url));
  const isShort = durationMs > 0 && durationMs <= LONGEST_MS;
  const shouldMeasure = canRead && isShort && known.length === 0 && measured === undefined;

  useEffect(() => {
    if (ref.current === null || !shouldMeasure) return;
    let isGone = false;
    const measure = () =>
      void measureSound(url)
        .then((loudness) => {
          keepLoudness(url, loudness);
          if (!isGone) setMeasured(loudness);
        })
        .catch(() => undefined);
    const stopWatching = watchNearView(ref.current, measure, 0);
    return () => {
      isGone = true;
      stopWatching();
    };
  }, [ref, url, shouldMeasure]);

  return known.length === 0 ? measured : known;
}
