import type { ChatBodyBlock } from "@airdust/contracts";

import { tidyMessage } from "./tidyMessage.ts";
import { isMapsAddress, readHost, readMapPlace } from "./webAddressNames.ts";

const PLACE_POSITION = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/;
const POSITION = /^@?(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/;
const MAY_HAVE_MAP = /maps/i;

/** A place on Google Maps or Apple Maps that a link opens. */
export interface MapLink {
  readonly url: string;
  /** What the place is looked up by when its position is not known. */
  readonly words?: string | undefined;
  /** Latitude and longitude, as `21.03,105.83`. */
  readonly position?: string | undefined;
}

function readPosition({ pathname, searchParams }: URL): string | undefined {
  const asked = ["ll", "q", "query"].map((key) => searchParams.get(key) ?? "");
  const shown = pathname.split("/").filter((part) => part.startsWith("@"));
  const found =
    PLACE_POSITION.exec(pathname) ??
    [...asked, ...shown].map((text) => POSITION.exec(text)).find((match) => match !== null);
  return found ? `${found[1]},${found[2]}` : undefined;
}

/** Reads which place a link opens. Nothing for any other link. */
export function readMapLink(url: string): MapLink | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  if (!isMapsAddress(parsed)) return undefined;
  const words = readMapPlace(url);
  const position = readPosition(parsed);
  return words === undefined && position === undefined ? undefined : { url, words, position };
}

/** The app a link to a place opens in. */
export const nameMapsApp = ({ url }: MapLink) =>
  readHost(url).endsWith("apple.com") ? "Apple Maps" : "Google Maps";

/** The places a message links to, each once. */
export function listMapLinks(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<MapLink> {
  const mayHaveMap = ({ spans }: ChatBodyBlock) =>
    spans.some(({ text, href = "" }) => MAY_HAVE_MAP.test(text) || MAY_HAVE_MAP.test(href));
  const found = new Map<string, MapLink>();
  for (const { spans } of tidyMessage(blocks.filter(mayHaveMap))) {
    for (const { href } of spans) {
      const link = href === undefined ? undefined : readMapLink(href);
      if (link !== undefined) found.set(link.words ?? link.position ?? link.url, link);
    }
  }
  return [...found.values()];
}
