import type { ChatLinkView } from "@airdust/contracts";

import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { PageCard } from "../../links/PageCard.tsx";
import { PagePreview } from "../../links/PagePreview.tsx";
import { PlacePreview } from "../../places/PlacePreview.tsx";
import { toFileUrl } from "./messageFiles.ts";
import type { MessageLinkCards } from "./messageLinkCards.ts";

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
export function MessageLinks(props: { readonly msg: ChatEntry; readonly cards: MessageLinkCards }) {
  const { msg, cards } = props;
  return (
    <>
      {cards.places.map((place) => (
        <PlacePreview key={place.url} place={place} />
      ))}
      {keyedLinks(cards.pages).map(({ key, link }) => (
        <PageCard
          key={key}
          url={link.url}
          title={link.title}
          note={link.host}
          pictureUrl={link.pictureId && toFileUrl(msg.id, link.pictureId, "preview")}
        />
      ))}
      {cards.otherPages.map((url) => (
        <PagePreview key={url} url={url} />
      ))}
    </>
  );
}
