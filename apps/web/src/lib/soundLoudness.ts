import { type RefObject, useEffect, useState } from "react";

import type { AttachmentView } from "@airdust/contracts";

import { watchNearView } from "./nearView.ts";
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
 * `ref` comes near what is on screen.
 */
export function useSoundLoudness(
  url: string,
  sound: AttachmentView,
  ref: RefObject<Element | null>,
): ReadonlyArray<number> | undefined {
  const { waveform, durationMs = 0, isDownloaded } = sound;
  const [measured, setMeasured] = useState(() => keptLoudness.get(url));
  const isShort = durationMs > 0 && durationMs <= LONGEST_MS;
  const isKnown = waveform !== undefined || measured !== undefined;
  const shouldMeasure = isDownloaded && isShort && !isKnown;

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

  return waveform ?? measured;
}
