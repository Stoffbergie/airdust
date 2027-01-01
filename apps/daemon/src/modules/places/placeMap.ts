import { resolveCalendarHelperPath } from "../../mac/calendarHelperPath.ts";
import { runMacHelper } from "../../mac/macHelper.ts";

const DRAW_TIMEOUT_MS = 12_000;

/** A place by its position, or else by the words Apple Maps finds it with. */
export interface PlaceMapWish {
  readonly words?: string | undefined;
  readonly latitude?: number | undefined;
  readonly longitude?: number | undefined;
  /** Whether the place is only somewhere around that position. */
  readonly isNear?: boolean | undefined;
  readonly isDark: boolean;
}

interface PlaceMapAnswer {
  readonly ok: boolean;
  readonly picture?: string | undefined;
}

let lastMap: Promise<unknown> = Promise.resolve();

async function drawNow(wish: PlaceMapWish): Promise<Uint8Array | undefined> {
  const answer = await runMacHelper<PlaceMapAnswer>(resolveCalendarHelperPath(), {
    flag: "--place-map",
    payload: wish,
    timeoutMs: DRAW_TIMEOUT_MS,
  });
  if (!("picture" in answer) || answer.picture === undefined) return undefined;
  return Buffer.from(answer.picture, "base64");
}

/** Has Apple Maps draw a small map around a place, one at a time, if it is still wanted by then. */
export function drawPlaceMap(
  wish: PlaceMapWish,
  isWanted: () => boolean,
): Promise<Uint8Array | undefined> {
  const map = lastMap.then(() => (isWanted() ? drawNow(wish) : undefined));
  lastMap = map.catch(() => undefined);
  return map;
}
