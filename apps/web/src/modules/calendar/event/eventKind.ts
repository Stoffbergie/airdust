import { findVideoCallUrl, unwrapLink } from "@airdust/shared/calendar/calendarLinks";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { nameLink, readPlace } from "../eventForm/eventForm.ts";
import { listGuests } from "../eventForm/eventGuests.ts";

/** What someone does for an event: join a call, go somewhere, meet others, or keep the time free. */
export interface EventKind {
  readonly kind: "call" | "place" | "people" | "own";
  readonly label: string;
}

const CALLS_BY_PLACE: ReadonlyArray<readonly [place: RegExp, name: string]> = [
  [/^(?:microsoft )?teams(?:[ -](?:meeting|call|vergadering))?$/i, "Teams call"],
  [/^google meet(?:[ -](?:meeting|call|vergadering))?$/i, "Google Meet call"],
  [/^zoom(?:[ -](?:meeting|call|vergadering))?$/i, "Zoom call"],
];

/** Names the call of an event. Some calendars only say so in its place and leave out the link. */
function nameCall(event: CalendarEventItem): string | undefined {
  const callUrl = findVideoCallUrl({ ...event, isCancelled: false });
  if (callUrl !== undefined) return nameLink(unwrapLink(callUrl));
  const places = (event.locationName ?? "").split(/\n|; /).map((place) => place.trim());
  return CALLS_BY_PLACE.find(([pattern]) => places.some((place) => pattern.test(place)))?.[1];
}

export function findEventKind(
  event: CalendarEventItem,
  ownAddresses: ReadonlyArray<string>,
): EventKind {
  const call = nameCall(event);
  if (call !== undefined) return { kind: "call", label: call };
  const place = readPlace(event);
  if (place !== undefined) return { kind: "place", label: place.name };
  const hasGuests = event.attendees.length > 0 && listGuests(event, ownAddresses).length > 0;
  if (hasGuests) return { kind: "people", label: "Meeting" };
  return { kind: "own", label: "Time set aside" };
}
