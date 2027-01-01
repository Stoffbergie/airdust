// @effect-diagnostics globalTimers:off
import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { PlaceSearchAnswer } from "@airdust/contracts";

import { readLink } from "../calendar/eventForm/eventForm.ts";

const MIN_LETTERS = 3;
const TYPING_PAUSE_MS = 350;

/** Whether an answer still goes for words that were typed on or partly taken away. */
const goesFor = (asked: string, words: string) =>
  asked.startsWith(words) || words.startsWith(asked);

/**
 * Asks Apple Maps for places once the typing pauses. The last answer stays until the next one is
 * there, so the list does not empty between two letters. Other words start with an empty list.
 */
export function usePlaceSearch(query: string): PlaceSearchAnswer | undefined {
  const [answer, setAnswer] = useState<{
    readonly words: string;
    readonly found: PlaceSearchAnswer;
  }>();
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
      if (isCurrent) setAnswer({ words, found: next });
    };
    const timer = setTimeout(() => void ask(), TYPING_PAUSE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [words, isAsked]);
  if (!isAsked || answer === undefined || !goesFor(answer.words, words)) return undefined;
  return answer.found;
}
