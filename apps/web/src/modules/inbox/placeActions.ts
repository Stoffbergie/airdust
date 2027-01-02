import type { IconName } from "../../ui/icons/icon.tsx";
import type { InboxItem } from "../../workspace/workspaceTypes.ts";
import { canArchiveSettled, isFlaggedChat, isKeptByFlag, readPlaceChange } from "./inboxItems.ts";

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

function listMainPlaces(item: InboxItem): ReadonlyArray<PlaceAction> {
  const placeChange = readPlaceChange(item);
  if (placeChange === "settle") return PLACES_OF_NEW;
  if (canArchiveSettled(item)) return ["archive"];
  return placeChange === "restore" ? ["restore"] : [];
}

/** What the buttons of a row offer, in their order. A row among the flagged ones has none. */
export function listPlaceActions(item: InboxItem): ReadonlyArray<PlaceAction> {
  return isKeptByFlag(item) ? [] : listMainPlaces(item);
}

/** What the header of an open item offers: a snooze too, and nothing for a flagged chat. */
export function listHeaderPlaces(item: InboxItem): ReadonlyArray<PlaceAction> {
  if (isFlaggedChat(item)) return [];
  const places = listMainPlaces(item);
  return places.includes("snooze") ? places : [...places, "snooze"];
}

/** What the menu of a row offers, also what its buttons have no room for. */
export function listMenuPlaces(item: InboxItem): ReadonlyArray<PlaceAction> {
  if (isFlaggedChat(item)) return [];
  const placeChange = readPlaceChange(item);
  if (placeChange === "settle") return PLACES_OF_NEW;
  const places: Array<PlaceAction> = ["snooze"];
  if (item.kind !== "channel" || canArchiveSettled(item)) places.unshift("archive");
  if (placeChange === "restore") places.push("restore");
  return places;
}
