import type { PlaceSearchAnswer } from "@airdust/contracts";

import { resolveCalendarHelperPath } from "../calendar/eventKitBridge.ts";
import { runMacHelper } from "../macHelper.ts";

const SEARCH_TIMEOUT_MS = 8000;
const MAX_PLACES = 6;

/** Asks Apple Maps which places fit words that are being typed. Only the words leave this Mac. */
export async function searchPlaces(words: string): Promise<PlaceSearchAnswer> {
  const answer = await runMacHelper<PlaceSearchAnswer>(resolveCalendarHelperPath(), {
    flag: "--places",
    payload: { words },
    timeoutMs: SEARCH_TIMEOUT_MS,
  });
  if (!("places" in answer)) return { ok: false, places: [] };
  return { ok: answer.ok, places: answer.places.slice(0, MAX_PLACES) };
}
