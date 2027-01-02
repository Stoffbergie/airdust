import type { IconName } from "../../ui/icons/icon.tsx";
import type { InboxItem } from "../../workspace/workspaceTypes.ts";
import { canArchiveSettled, readPlaceChange } from "./inboxItems.ts";

/** What the person can do with an item to change its place. */
export type PlaceAction = "settle" | "archive" | "snooze" | "restore";

interface PlaceLook {
  readonly label: string;
  readonly shortcut?: string;
  readonly icon: IconName;
}

export const PLACE_LOOKS: Readonly<Record<PlaceAction, PlaceLook>> = {
  settle: { label: "Settle", shortcut: "E", icon: "check" },
  archive: { label: "Archive", shortcut: "A", icon: "archive" },
  snooze: { label: "Snooze", shortcut: "H", icon: "clock" },
  restore: { label: "Move to New", icon: "move-up" },
};

const PLACES_OF_NEW: ReadonlyArray<PlaceAction> = ["settle", "archive", "snooze"];

/**
 * What the buttons of a row offer, in their order. One that its flag keeps in place has nothing to
 * move back.
 */
export function listPlaceActions(item: InboxItem): ReadonlyArray<PlaceAction> {
  const placeChange = readPlaceChange(item);
  if (placeChange === "settle") return PLACES_OF_NEW;
  const isInPlace = placeChange === undefined;
  if (canArchiveSettled(item)) return isInPlace ? ["archive", "snooze"] : ["archive"];
  return isInPlace ? ["snooze"] : ["restore"];
}

/** What the header of an open item offers: the same, and always a snooze. */
export function listHeaderPlaces(item: InboxItem): ReadonlyArray<PlaceAction> {
  const places = listPlaceActions(item);
  return places.includes("snooze") ? places : [...places, "snooze"];
}

/** What the menu of a row offers, also what its buttons have no room for. */
export function listMenuPlaces(item: InboxItem): ReadonlyArray<PlaceAction> {
  const placeChange = readPlaceChange(item);
  if (placeChange === "settle") return PLACES_OF_NEW;
  const places: Array<PlaceAction> = ["snooze"];
  if (item.kind !== "channel" || canArchiveSettled(item)) places.unshift("archive");
  if (placeChange === "restore") places.push("restore");
  return places;
}
