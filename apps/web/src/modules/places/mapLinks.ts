import type { ChatBodyBlock } from "@airdust/contracts";
import { tidyMessage } from "@airdust/shared/chat/tidyMessage";
import { isMapsAddress, readHost, readMapPlace } from "@airdust/shared/links/webAddressNames";

const PLACE_POSITION = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/;
const POSITION = /^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?=\s*(?:\(|$))/;
const SHOWN_POSITION = /^\/maps\/place\/[^/]+\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/;
const ROUTE_OR_SEARCH = /^\/maps\/(?:dir|search\/[^/])|^\/(?:directions|search)/;
const ROUTE_KEYS = ["daddr", "saddr", "destination"];
const MAY_HAVE_MAP = /maps/i;

/** A place on Google Maps or Apple Maps that a link opens. */
export interface MapLink {
  readonly url: string;
  readonly name?: string | undefined;
  readonly address?: string | undefined;
  /** What the place is looked up by when its position is not known. */
  readonly words?: string | undefined;
  /** Latitude and longitude, as `21.03,105.83`. */
  readonly position?: string | undefined;
  /** The middle of the map the link opens, which is only somewhere around the place. */
  readonly near?: string | undefined;
}

const joinPosition = (found: RegExpExecArray | null | undefined) =>
  found ? `${found[1]},${found[2]}` : undefined;

const isApple = (url: string) => readHost(url) === "maps.apple.com";

/** Where a place is. For Google, `ll` is only the middle of the map around it. */
function readPosition({ href, pathname, searchParams }: URL): string | undefined {
  const keys = isApple(href) ? ["coordinate", "ll", "q"] : ["q", "query"];
  const asked = keys.map((key) => searchParams.get(key) ?? "");
  const found =
    PLACE_POSITION.exec(pathname) ??
    asked.map((text) => POSITION.exec(text)).find((match) => match !== null);
  return joinPosition(found);
}

/** The name and the address of a place. Without its own address, the name can hold both. */
function readName(url: URL): Pick<MapLink, "name" | "address" | "words"> {
  const words = readMapPlace(url.href);
  if (words === undefined) return {};
  const address = url.searchParams.get("address");
  if (address && address !== words) return { name: words, address, words: `${words}, ${address}` };
  const [name, ...rest] = words.split(/,\s+/);
  return { name, address: rest.join(", ") || undefined, words };
}

/** Reads which place a link opens. Nothing for a route, a search or any other link. */
export function readMapLink(url: string): MapLink | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  if (!isMapsAddress(parsed) || ROUTE_OR_SEARCH.test(parsed.pathname)) return undefined;
  if (ROUTE_KEYS.some((key) => parsed.searchParams.has(key))) return undefined;
  const place = readName(parsed);
  const position = readPosition(parsed);
  if (place.words === undefined && position === undefined) return undefined;
  const near = joinPosition(
    SHOWN_POSITION.exec(parsed.pathname) ?? POSITION.exec(parsed.searchParams.get("ll") ?? ""),
  );
  return { url, ...place, position, near: position === undefined ? near : undefined };
}

/** Tells places apart, whatever else their links say. */
export const toPlaceKey = ({ url, words, position, near = "" }: MapLink) =>
  position ?? (words === undefined ? url : `${words} ${near}`);

/** The app a link to a place opens in. */
export const nameMapsApp = ({ url }: MapLink) => (isApple(url) ? "Apple Maps" : "Google Maps");

/** The places a message links to, each once. What it quotes or passes on is left out. */
export function listMapLinks(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<MapLink> {
  const mayHaveMap = ({ kind, spans }: ChatBodyBlock) =>
    kind !== "quote" &&
    spans.some(({ text, href = "" }) => MAY_HAVE_MAP.test(text) || MAY_HAVE_MAP.test(href));
  const found = new Map<string, MapLink>();
  for (const { spans } of tidyMessage(blocks.filter(mayHaveMap))) {
    for (const { href } of spans) {
      const link = href === undefined ? undefined : readMapLink(href);
      if (link !== undefined) found.set(toPlaceKey(link), link);
    }
  }
  return [...found.values()];
}
