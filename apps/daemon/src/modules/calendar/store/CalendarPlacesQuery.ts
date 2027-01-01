import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView, CalendarPlaceView } from "@airdust/contracts";
import { isLink, removeLinks } from "@airdust/shared/calendar/calendarLinks";

import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";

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

interface EventPlaceEntry {
  readonly key: string;
  readonly name: string;
  readonly address?: string | undefined;
  readonly isRoom: boolean;
  readonly email?: string | undefined;
}

function listRoomEntries(
  rooms: ReadonlyArray<CalendarAttendeeView>,
  addressByKey: ReadonlyMap<string, UsedPlace>,
): Array<EventPlaceEntry> {
  const byKey = Map.groupBy(rooms, toKey);
  const results: Array<EventPlaceEntry> = [];
  for (const [key, list] of byKey) {
    const byEmail = Map.groupBy(list, (room) => room.email.toLowerCase());
    const hasAnyEmail = [...byEmail.keys()].some((email) => email !== "");
    const activeEntries = [...byEmail.entries()].filter(
      ([email, copies]) =>
        (email !== "" || !hasAnyEmail) &&
        copies.every(({ responseStatus }) => responseStatus !== "declined"),
    );
    const hasDistinctEmails = activeEntries.filter(([email]) => email !== "").length > 1;
    const sharedAddress = hasDistinctEmails ? undefined : addressByKey.get(key)?.address;
    for (const [email, [room]] of activeEntries) {
      if (room === undefined) continue;
      results.push({
        key,
        name: room.name,
        address: sharedAddress,
        isRoom: email !== "",
        email: email || undefined,
      });
    }
  }
  return results;
}

/** Where one event was, read from its copy in every calendar. A room that declined is left out. */
function listPlaces(copies: ReadonlyArray<PastEvent>): Array<EventPlaceEntry> {
  const rooms = copies
    .flatMap((copy) => parseJsonSafe<Array<CalendarAttendeeView>>(copy.attendees_json, []))
    .filter(({ role, name }) => role === "Room" && isPlaceName(name));
  const roomKeys = new Set(rooms.map(toKey));
  const places = new Map<string, UsedPlace>();
  for (const copy of copies) {
    for (const part of splitPlaces(copy.location_name ?? "")) {
      const place = {
        name: part.name,
        address: part.address ?? (copy.location_address || undefined),
      };
      const known = places.get(toKey(place));
      if (known === undefined || (known.address === undefined && place.address !== undefined)) {
        places.set(toKey(place), place);
      }
    }
  }
  const plain: Array<EventPlaceEntry> = [...places]
    .filter(([key]) => !roomKeys.has(key))
    .map(([key, place]) => ({ key, ...place, isRoom: false, email: undefined }));
  return [...plain, ...listRoomEntries(rooms, places)];
}

function mergeRoomAndAddress(
  entries: ReadonlyArray<CalendarPlaceView>,
  bare: CalendarPlaceView | undefined,
): CalendarPlaceView | undefined {
  const rooms = entries.filter((place) => place.email !== undefined);
  const addressed = entries.filter((place) => place.email === undefined);
  if (rooms.length !== 1 || addressed.length !== 1) return undefined;
  const [room] = rooms;
  const [addr] = addressed;
  if (room === undefined || addr === undefined) return undefined;
  const hasConflict =
    room.address !== undefined &&
    addr.address !== undefined &&
    room.address.toLowerCase() !== addr.address.toLowerCase();
  if (hasConflict) return undefined;
  const timesUsed = room.timesUsed + addr.timesUsed + (bare?.timesUsed ?? 0);
  return { ...room, address: room.address ?? addr.address, timesUsed };
}

/** A name without an address belongs to the one address known for it, and to none of several. */
function joinBareName(sameName: ReadonlyMap<string, CalendarPlaceView>): Array<CalendarPlaceView> {
  const bare = sameName.get("");
  const entries = [...sameName.values()].filter((place) => place !== bare);
  const merged = mergeRoomAndAddress(entries, bare);
  if (merged !== undefined) return [merged];
  const [only] = entries;
  if (bare === undefined || entries.length > 1) return entries;
  if (only === undefined) return [bare];
  const timesUsed = only.timesUsed + bare.timesUsed;
  const isRoom = only.isRoom || bare.isRoom;
  return [{ ...only, isRoom, email: only.email ?? bare.email, timesUsed }];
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
  for (const { key, name, address, isRoom, email } of [...events.values()].flatMap(listPlaces)) {
    const sameName = byName.get(key) ?? new Map<string, CalendarPlaceView>();
    const identity = email?.toLowerCase() ?? address ?? "";
    const known = sameName.get(identity);
    sameName.set(identity, {
      name: known?.name ?? name,
      address: known?.address ?? address,
      isRoom: isRoom || known?.isRoom === true,
      email: known?.email ?? email,
      timesUsed: (known?.timesUsed ?? 0) + 1,
    });
    byName.set(key, sameName);
  }
  return [...byName.values()]
    .flatMap(joinBareName)
    .sort((a, b) => b.timesUsed - a.timesUsed)
    .slice(0, MAX_PLACES);
}
