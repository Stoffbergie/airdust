import { findVideoCallUrl, isLink } from "@airdust/shared/calendarLinks";

import type { CalendarEventItem } from "../workspaceTypes.ts";
import { nameLink } from "./eventForm.ts";

/** What someone does for an event: join a call, go somewhere, meet others, or keep the time free. */
export interface EventKind {
  readonly kind: "call" | "place" | "people" | "own";
  readonly label: string;
}

const CALLS_BY_PLACE: ReadonlyArray<readonly [place: RegExp, name: string]> = [
  [/\bmicrosoft teams\b|^teams(?: meeting| call)?$/i, "Teams call"],
  [/\bgoogle meet\b/i, "Google Meet call"],
  [/\bzoom (?:meeting|call)\b|^zoom$/i, "Zoom call"],
];

/** Names the call of an event. Some calendars only say so in its place and leave out the link. */
function nameCall(event: CalendarEventItem): string | undefined {
  const callUrl = findVideoCallUrl(event);
  if (callUrl !== undefined) return nameLink(callUrl);
  const place = event.locationName?.trim() ?? "";
  return CALLS_BY_PLACE.find(([pattern]) => pattern.test(place))?.[1];
}

export function findEventKind(event: CalendarEventItem): EventKind {
  const call = nameCall(event);
  if (call !== undefined) return { kind: "call", label: call };
  const place = event.locationName?.trim() || event.locationAddress?.trim();
  if (place && !isLink(place)) return { kind: "place", label: place };
  const hasOthers = event.attendees.some(({ role }) => role !== "You" && role !== "Room");
  if (hasOthers) return { kind: "people", label: "Meeting" };
  return { kind: "own", label: "Time set aside" };
}
