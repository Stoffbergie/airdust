import type { ItemPlace } from "@airdust/shared/links/itemLink";

let opener: ((place: ItemPlace) => void) | undefined;

/** Has the workspace open the places that links inside Airdust lead to. */
export function followOpenedPlaces(onOpen: (place: ItemPlace) => void): () => void {
  opener = onOpen;
  return () => {
    if (opener === onOpen) opener = undefined;
  };
}

/** Shows a mail, chat, event or reminder in this window. */
export function openPlace(place: ItemPlace): void {
  opener?.(place);
}
