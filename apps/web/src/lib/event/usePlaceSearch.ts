// @effect-diagnostics globalTimers:off
import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { PlaceSearchAnswer } from "@airdust/contracts";

import { readLink } from "./eventForm.ts";

const MIN_LETTERS = 3;
const TYPING_PAUSE_MS = 350;

/**
 * Asks Apple Maps for places once the typing pauses. The last answer stays until the next one is
 * there, so the list does not empty between two letters.
 */
export function usePlaceSearch(query: string): PlaceSearchAnswer | undefined {
  const [answer, setAnswer] = useState<PlaceSearchAnswer>();
  const answersRef = useRef(new Map<string, PlaceSearchAnswer>());
  const words = query.trim();
  const isAsked = words.length >= MIN_LETTERS && readLink(words) === undefined;
  useEffect(() => {
    if (!isAsked) return;
    let isCurrent = true;
    const ask = async () => {
      const known = answersRef.current.get(words);
      const next =
        known ??
        (await callDaemonRpc<PlaceSearchAnswer>("calendar.searchPlaces", { words }).catch(
          (): PlaceSearchAnswer => ({ ok: false, places: [] }),
        ));
      if (next.ok) answersRef.current.set(words, next);
      if (isCurrent) setAnswer(next);
    };
    const timer = setTimeout(() => void ask(), TYPING_PAUSE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [words, isAsked]);
  return isAsked ? answer : undefined;
}
