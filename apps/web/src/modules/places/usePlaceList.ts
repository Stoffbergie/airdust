import { useState } from "react";

import type { CalendarPlaceView, PlaceSearchAnswer } from "@airdust/contracts";

import { type KnownTimes, offerPlaces, placeKey } from "../calendar/times/roomTimes.ts";
import type { EventSpan } from "../calendar/views/calendarEventTimes.ts";
import { usePlaceSearch } from "./usePlaceSearch.ts";

/**
 * The places that fit what is typed, and the one the arrow keys are on. The list stays as it is
 * while someone goes through it.
 */
export function usePlaceList(
  options: {
    readonly places: ReadonlyArray<CalendarPlaceView>;
    readonly times: EventSpan;
    readonly known: KnownTimes;
  },
  field: { readonly query: string; readonly isOpen: boolean; readonly isComposing: boolean },
) {
  const { query, isOpen, isComposing } = field;
  const [picking, setPicking] = useState<{
    readonly key: string;
    readonly search: PlaceSearchAnswer | undefined;
  }>();
  if (!isOpen && picking !== undefined) setPicking(undefined);
  const latest = usePlaceSearch(isOpen && !isComposing ? query : "");
  const search = picking === undefined ? latest : picking.search;
  const offered = isOpen ? offerPlaces({ ...options, query, found: search?.places }) : [];
  const active = offered.findIndex(({ place }) => placeKey(place) === picking?.key);
  return {
    search,
    offered,
    active,
    move: (step: number) => {
      const firstIndex = step > 0 ? 0 : offered.length - 1;
      const next = active >= 0 ? (active + step + offered.length) % offered.length : firstIndex;
      const row = offered[next];
      setPicking(row && { key: placeKey(row.place), search });
    },
    letGo: () => setPicking(undefined),
  };
}
