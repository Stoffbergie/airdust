import { useContext, useMemo } from "react";

import type { ChatLinkView } from "@airdust/contracts";
import { listMapLinks, readMapLink, toPlaceKey } from "@airdust/shared/mapLinks";
import { dropHash, listPageLinks } from "@airdust/shared/pageLinks";
import { removeTracking } from "@airdust/shared/webAddressNames";

import { ChatPersonContext } from "../lib/chatPersonContext.ts";
import { toFileUrl } from "../lib/messageFiles.ts";
import { isWhatsApp } from "../lib/whatsappSending.ts";
import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { PageCard } from "./PageCard.tsx";
import { PagePreview } from "./PagePreview.tsx";
import { PlacePreview } from "./PlacePreview.tsx";

const MAX_CARDS = 3;

function keyedLinks(links: ReadonlyArray<ChatLinkView>) {
  const seen = new Map<string, number>();
  return links.map((link) => {
    const base = `${link.url} ${link.title} ${link.pictureId ?? ""}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base} #${String(count)}`, link };
  });
}

/**
 * The pages of a sent message that the chat app itself says nothing about. Teams and Slack tell of
 * all they may show.
 */
function listOtherPages(msg: ChatEntry, accountId: string | undefined): ReadonlyArray<string> {
  if (!isWhatsApp(accountId) || msg.delivery !== undefined) return [];
  const described = new Set(msg.links.map(({ url }) => dropHash(removeTracking(url))));
  return listPageLinks(msg.blocks).filter((url) => !described.has(dropHash(url)));
}

/** What the links of a message lead to: places on a map, and pages. */
export function MessageLinks({ msg }: { readonly msg: ChatEntry }) {
  const { accountId } = useContext(ChatPersonContext);
  const places = useMemo(() => listMapLinks(msg.blocks).slice(0, MAX_CARDS), [msg.blocks]);
  const otherPages = useMemo(() => listOtherPages(msg, accountId), [msg, accountId]);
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
        <PageCard
          key={key}
          url={link.url}
          title={link.title}
          note={link.host}
          pictureUrl={link.pictureId && toFileUrl(msg.id, link.pictureId, "preview")}
        />
      ))}
      {otherPages.slice(0, Math.max(0, MAX_CARDS - places.length - pages.length)).map((url) => (
        <PagePreview key={url} url={url} />
      ))}
    </>
  );
}
