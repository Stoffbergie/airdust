import type { ChatLinkView } from "@airdust/contracts";
import { listMapLinks, type MapLink, readMapLink, toPlaceKey } from "@airdust/shared/mapLinks";
import { dropHash, listPageLinks } from "@airdust/shared/pageLinks";
import { nameAddress, removeTracking, showsItsAddress } from "@airdust/shared/webAddressNames";

import { isWhatsApp } from "./whatsappSending.ts";
import type { ChatEntry } from "./workspaceTypes.ts";

const MAX_CARDS = 3;
const NOT_IN_NAME = /[^\p{L}\p{N}]+/gu;

/** The cards below a message, one for each link that something is known of. */
export interface MessageLinkCards {
  readonly places: ReadonlyArray<MapLink>;
  /** Pages the chat app itself describes. */
  readonly pages: ReadonlyArray<ChatLinkView>;
  /** Public pages nobody described. */
  readonly otherPages: ReadonlyArray<string>;
}

const toPageKey = (url: string) => dropHash(removeTracking(url)).replace(/\/$/, "");

/** Whether a title says no more than the site, such as "- YouTube". */
function namesOnlySite({ title, host }: ChatLinkView): boolean {
  const words = title.toLowerCase().replaceAll(NOT_IN_NAME, "");
  return [...host.split("."), host.replaceAll(".", "")].includes(words);
}

/** Lists the cards of a message. Teams and Slack tell of all the pages they may show. */
export function listLinkCards(msg: ChatEntry, accountId: string | undefined): MessageLinkCards {
  const places = listMapLinks(msg.blocks).slice(0, MAX_CARDS);
  const placeKeys = new Set(places.map(toPlaceKey));
  const pages = msg.links.filter((link) => {
    const place = readMapLink(link.url);
    const isPlace = place !== undefined && placeKeys.has(toPlaceKey(place));
    return !isPlace && !(isWhatsApp(accountId) && namesOnlySite(link));
  });
  const described = new Set(pages.map(({ url }) => toPageKey(url)));
  const canReadPages = isWhatsApp(accountId) && msg.delivery === undefined;
  const otherPages = canReadPages ? listPageLinks(msg.blocks) : [];
  const room = Math.max(0, MAX_CARDS - places.length - pages.length);
  return {
    places,
    pages,
    otherPages: otherPages.filter((url) => !described.has(toPageKey(url))).slice(0, room),
  };
}

/** Whether a message is nothing but the address that a card below it already opens. */
export function isOnlyCardLink(msg: ChatEntry, cards: MessageLinkCards): boolean {
  const [block, ...others] = msg.blocks.filter(({ kind }) => kind !== "quote");
  if (block?.kind !== "text" || others.length > 0 || msg.edited === true) return false;
  const [link, ...rest] = block.spans.filter(({ text }) => text.trim() !== "");
  if (link === undefined || rest.length > 0) return false;
  const address = removeTracking(link.href ?? link.text.trim());
  const label = removeTracking(link.text.trim());
  if (!showsItsAddress(label, address) && label !== nameAddress(address)) return false;
  const opened = [...cards.places, ...cards.pages].map(({ url }) => url);
  return [...opened, ...cards.otherPages].some((url) => toPageKey(url) === toPageKey(address));
}
