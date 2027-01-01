import type { FirstRunTileData } from "./firstRunSources.ts";

/** Whether this is WhatsApp before it was added, which takes more than signing in. */
export function isNewWhatsApp({ id, isSignedOut }: FirstRunTileData): boolean {
  return id === "whatsapp" && isSignedOut;
}

/** Whether something opens from a tile: accounts to choose from, or the steps for WhatsApp. */
export function canOpenTile(tile: FirstRunTileData | undefined): boolean {
  return tile !== undefined && (tile.countLabel !== undefined || isNewWhatsApp(tile));
}
