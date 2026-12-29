import type { BusyTimesView, CalendarPlaceView, PlaceSearchAnswer } from "@airdust/contracts";

import type { EventSpan } from "../calendarEventTimes.ts";
import { describePlace, type EventPlace, nameLink, readLink } from "./eventForm.ts";
import type { PersonTimes } from "./freeTimes.ts";

const MAX_OFFERED = 6;
const MAX_OFFERED_BESIDE_FOUND = 3;

/** The busy times of people and rooms, by address in small letters. */
export type KnownTimes = ReadonlyMap<string, BusyTimesView>;

/** Whether a room is free at a time. Nothing when that is not known. */
export interface RoomState {
  readonly busyUntil?: number | undefined;
}

export function findRoomState(
  email: string | undefined,
  times: EventSpan,
  known: KnownTimes,
): RoomState | undefined {
  const answer = email === undefined ? undefined : known.get(email.toLowerCase());
  if (answer === undefined) return undefined;
  const ordered = answer.busy.toSorted((a, b) => a.startAt - b.startAt);
  const first = ordered.find(
    ({ startAt, endAt }) => startAt < times.endAt && endAt > times.startAt,
  );
  if (first === undefined) return answer.isKnown ? { busyUntil: undefined } : undefined;
  let busyUntil = first.endAt;
  for (const span of ordered) {
    if (span.startAt <= busyUntil) busyUntil = Math.max(busyUntil, span.endAt);
  }
  return { busyUntil };
}

/** A place in the list, with whether it is free when it is a room. */
export interface OfferedPlace {
  readonly place: EventPlace;
  readonly room?: RoomState | undefined;
  /** The words as they were typed, for a place that nobody knows. */
  readonly isTyped?: boolean | undefined;
  /** Whether Apple Maps found it. */
  readonly isFound?: boolean | undefined;
}

/** Tells the places of a list apart. */
export const placeKey = (place: EventPlace) =>
  `${place.name} ${place.email ?? ""} ${place.address ?? ""}`;

function toEventPlace({ name, address, isRoom, email }: CalendarPlaceView): EventPlace {
  return { kind: isRoom ? "room" : "place", name, address, email };
}

/** Keeps plain places and rooms that belong to the chosen calendar's company when known. */
export function filterPlacesForCompany(
  places: ReadonlyArray<CalendarPlaceView>,
  companyAddress: string | undefined,
): ReadonlyArray<CalendarPlaceView> {
  const company = companyAddress?.trim().toLowerCase().split("@")[1] ?? "";
  return places.filter((place) => {
    if (!place.isRoom) return true;
    if (company === "" || place.email === undefined) return false;
    return place.email.trim().toLowerCase().split("@")[1] === company;
  });
}

/** Returns a chosen room when the chosen calendar cannot book it. */
export function findUnbookableRoom(
  place: EventPlace | undefined,
  canInvite: boolean,
  companyAddress: string | undefined,
): EventPlace | undefined {
  if (place?.kind !== "room" || place.email === undefined) return undefined;
  const company = companyAddress?.trim().toLowerCase().split("@")[1] ?? "";
  if (!canInvite || company === "") return place;
  return place.email.trim().toLowerCase().split("@")[1] === company ? undefined : place;
}

function toOffered(place: CalendarPlaceView, times: EventSpan, known: KnownTimes): OfferedPlace {
  const room = place.isRoom ? findRoomState(place.email, times, known) : undefined;
  return { place: toEventPlace(place), room };
}

function rankOffered({ place, room }: OfferedPlace): number {
  if (place.kind !== "room") return 3;
  if (room === undefined) return 1;
  return room.busyUntil === undefined ? 0 : 2;
}

/** Reads what was typed as the place it names, or as a place or link of its own. */
export function readTypedPlace(
  text: string,
  places: ReadonlyArray<CalendarPlaceView>,
  availability?: { readonly times: EventSpan; readonly known: KnownTimes },
): EventPlace | undefined {
  const typed = text.trim();
  if (typed === "") return undefined;
  const url = readLink(typed);
  if (url !== undefined) return { kind: "link", name: nameLink(url), url };
  const matches = places.filter((place) => place.name.toLowerCase() === typed.toLowerCase());
  if (matches.length === 0) return { kind: "place", name: typed };
  if (availability === undefined || matches.length === 1) return toEventPlace(matches[0]!);
  const ranked = matches
    .map((place) => toOffered(place, availability.times, availability.known))
    .toSorted((a, b) => rankOffered(a) - rankOffered(b));
  return ranked[0]!.place;
}

/**
 * The places that fit what is typed: free rooms, other rooms, earlier places, those Apple Maps
 * found, and the typed text itself.
 */
export function offerPlaces(options: {
  readonly places: ReadonlyArray<CalendarPlaceView>;
  readonly query: string;
  readonly times: EventSpan;
  readonly known: KnownTimes;
  /** What Apple Maps found. Left out while it is not asked. */
  readonly found?: PlaceSearchAnswer["places"] | undefined;
}): ReadonlyArray<OfferedPlace> {
  const query = options.query.trim().toLowerCase();
  const known = options.places
    .filter(({ name, address = "" }) => `${name} ${address}`.toLowerCase().includes(query))
    .map((place) => toOffered(place, options.times, options.known));
  const knownByName = new Map(known.map((option) => [describePlace(option.place), option]));
  const found = (options.found ?? []).map((view): EventPlace => ({ kind: "place", ...view }));
  const hasNewPlaces = found.some((place) => !knownByName.has(describePlace(place)));
  const maxKnown = hasNewPlaces ? MAX_OFFERED_BESIDE_FOUND : MAX_OFFERED;
  const earlier = known.toSorted((a, b) => rankOffered(a) - rankOffered(b)).slice(0, maxKnown);
  const listed = new Set(earlier.map(({ place }) => describePlace(place)));
  const offered = [...earlier];
  for (const place of found) {
    const name = describePlace(place);
    if (!listed.has(name)) offered.push(knownByName.get(name) ?? { place, isFound: true });
    listed.add(name);
  }
  const typed = readTypedPlace(options.query, options.places, options);
  if (typed === undefined || listed.has(describePlace(typed))) return offered;
  const isOwnWords = typed.email === undefined && typed.address === undefined;
  return [...offered, { place: typed, isTyped: isOwnWords }];
}

/** The chosen room as a busy-time entry when its calendar has any known busy times. */
export function listRoomBusy(
  place: EventPlace | undefined,
  known: KnownTimes,
): ReadonlyArray<PersonTimes> {
  if (place?.kind !== "room" || place.email === undefined) return [];
  const answer = known.get(place.email.toLowerCase());
  if (answer === undefined || (!answer.isKnown && answer.busy.length === 0)) return [];
  return [{ email: answer.email, name: place.name, isKnown: answer.isKnown, busy: answer.busy }];
}

/** Whether the chosen room's availability has already been checked (or no room needs checking). */
export function isRoomKnown(
  canInvite: boolean,
  place: EventPlace | undefined,
  known: KnownTimes,
): boolean {
  if (!canInvite || place?.kind !== "room" || place.email === undefined) return true;
  return known.has(place.email.toLowerCase());
}

/** The room addresses to ask busy times for. */
export function collectRoomEmails(
  canInvite: boolean,
  places: ReadonlyArray<{ readonly email?: string | undefined }>,
  place: EventPlace | undefined,
): ReadonlyArray<string> {
  if (!canInvite) return [];
  const chosen = place?.kind === "room" && place.email !== undefined ? [place.email] : [];
  return [...new Set([...chosen, ...places.flatMap(({ email }) => email ?? [])])];
}
