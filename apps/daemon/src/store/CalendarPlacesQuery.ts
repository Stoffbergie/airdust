import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView, CalendarPlaceView } from "@airdust/contracts";
import { isLink, removeLinks } from "@airdust/shared/calendarLinks";

import { parseJsonSafe, sqlAll } from "./queryRows.ts";

const MAX_PLACES = 300;
const ONLINE_CALL_RE =
  /^(?:(?:microsoft )?teams|zoom|google meet)(?: (?:meeting|call|vergadering))?$/i;

interface PastEvent {
  readonly ical_uid: string;
  readonly occurrence_key: string;
  readonly location_name: string | null;
  readonly location_address: string | null;
  readonly attendees_json: string;
}

interface UsedPlace {
  readonly name: string;
  readonly address?: string | undefined;
}

const toKey = ({ name }: { readonly name: string }) => name.toLowerCase();

function isPlaceName(name: string): boolean {
  return name !== "" && !isLink(name) && !ONLINE_CALL_RE.test(name);
}

/** Exchange writes several places in one field, such as a room and the name of the call. */
function splitPlaces(locationName: string): Array<UsedPlace> {
  const lines = removeLinks(locationName)
    .split("\n")
    .map((line) =>
      line.split(";").map((part) => part.replace(/(?<![\s:,|-])[\s:,|-]+$/, "").trim()),
    )
    .map((parts) => parts.filter(isPlaceName))
    .filter((parts) => parts.length > 0);
  const [names = [], ...otherLines] = lines;
  const address = otherLines.map((parts) => parts.join("; ")).join(", ") || undefined;
  return names.map((name) => ({ name, address }));
}

/** Where one event was, read from its copy in every calendar. A room that declined is left out. */
function listPlaces(copies: ReadonlyArray<PastEvent>) {
  const rooms = copies
    .flatMap((copy) => parseJsonSafe<Array<CalendarAttendeeView>>(copy.attendees_json, []))
    .filter(({ role, name }) => role === "Room" && isPlaceName(name));
  const roomKeys = new Set(rooms.map(toKey));
  const declinedKeys = new Set(
    rooms.filter(({ responseStatus }) => responseStatus === "declined").map(toKey),
  );
  const named = copies.flatMap((copy) =>
    splitPlaces(copy.location_name ?? "").map(({ name, address }) => ({
      name,
      address: address ?? (copy.location_address || undefined),
    })),
  );
  const places = new Map<string, UsedPlace>();
  for (const place of [...named, ...rooms.map(({ name }): UsedPlace => ({ name }))]) {
    const known = places.get(toKey(place));
    const saysMore = known?.address === undefined && place.address !== undefined;
    if (known === undefined || saysMore) places.set(toKey(place), place);
  }
  return [...places]
    .filter(([key]) => !declinedKeys.has(key))
    .map(([key, place]) => ({ key, ...place, isRoom: roomKeys.has(key) }));
}

/** A name without an address belongs to the one address known for it, and to none of several. */
function joinBareName(sameName: ReadonlyMap<string, CalendarPlaceView>): Array<CalendarPlaceView> {
  const bare = sameName.get("");
  const addressed = [...sameName.values()].filter((place) => place !== bare);
  const [only] = addressed;
  if (bare === undefined || addressed.length > 1) return addressed;
  if (only === undefined) return [bare];
  const timesUsed = only.timesUsed + bare.timesUsed;
  return [{ ...only, isRoom: only.isRoom || bare.isRoom, timesUsed }];
}

/**
 * Lists where past events of the calendars that are on took place, most used first. An event that
 * is in several calendars counts once. Places of the same name are the same unless their addresses
 * differ.
 */
export function queryCalendarPlaces(db: DatabaseSync, nowMs: number): Array<CalendarPlaceView> {
  const rows = sqlAll<PastEvent>(
    db,
    `SELECT ical_uid, occurrence_key, location_name, location_address, attendees_json
     FROM calendar_events
     WHERE is_cancelled = 0 AND rsvp_status <> 'declined' AND end_at < ?
       AND (location_name <> '' OR attendees_json LIKE '%"role":"Room"%')
       AND account_id IN (SELECT id FROM accounts WHERE enabled = 1)
     ORDER BY start_at DESC`,
    nowMs,
  );
  const events = Map.groupBy(rows, (row) => `${row.ical_uid}\n${row.occurrence_key}`);
  const byName = new Map<string, Map<string, CalendarPlaceView>>();
  for (const { key, name, address, isRoom } of [...events.values()].flatMap(listPlaces)) {
    const sameName = byName.get(key) ?? new Map<string, CalendarPlaceView>();
    const known = sameName.get(address ?? "");
    sameName.set(address ?? "", {
      name: known?.name ?? name,
      address,
      isRoom: isRoom || known?.isRoom === true,
      timesUsed: (known?.timesUsed ?? 0) + 1,
    });
    byName.set(key, sameName);
  }
  return [...byName.values()]
    .flatMap(joinBareName)
    .sort((a, b) => b.timesUsed - a.timesUsed)
    .slice(0, MAX_PLACES);
}
