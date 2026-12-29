import { useMemo } from "react";

import type { ChatLinkView } from "@airdust/contracts";
import { listMapLinks, readMapLink, toPlaceKey } from "@airdust/shared/mapLinks";

import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { LinkPreview } from "./LinkPreview.tsx";
import { PlacePreview } from "./PlacePreview.tsx";

const MAX_PLACES = 3;

function keyedLinks(links: ReadonlyArray<ChatLinkView>) {
  const seen = new Map<string, number>();
  return links.map((link) => {
    const base = `${link.url} ${link.title} ${link.pictureId ?? ""}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base} #${String(count)}`, link };
  });
}

/** What the links of a message lead to: places on a map, and pages. */
export function MessageLinks({ msg }: { readonly msg: ChatEntry }) {
  const places = useMemo(() => listMapLinks(msg.blocks).slice(0, MAX_PLACES), [msg.blocks]);
  const placeKeys = new Set(places.map(toPlaceKey));
  const pages = msg.links.filter(({ url }) => {
    const place = readMapLink(url);
    return place === undefined || !placeKeys.has(toPlaceKey(place));
  });
  return (
    <>
      {places.map((place) => (
        <PlacePreview key={place.url} place={place} />
      ))}
      {keyedLinks(pages).map(({ key, link }) => (
        <LinkPreview key={key} itemId={msg.id} link={link} />
      ))}
    </>
  );
}
