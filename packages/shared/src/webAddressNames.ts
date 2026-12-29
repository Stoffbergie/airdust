const TRACKING_KEY = /^(?:utm_\w+|fbclid|gclid|dclid|msclkid|igshid|igsh|mc_[ce]id|mkt_tok)$/i;
const TRACKING_IN_ADDRESS =
  /[?&](?:utm_|fbclid=|gclid=|dclid=|msclkid=|igshid=|igsh=|mc_[ce]id=|mkt_tok=)/i;
const GOOGLE_MAPS_HOST = /^(?:maps\.google(?:\.\w{2,3}){1,2}|(?:www\.)?google(?:\.\w{2,3}){1,2})$/;
const APPLE_MAPS_HOST = "maps.apple.com";
const COORDINATES = /^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/;
const NOT_IN_HOST = /[^\p{L}\p{N}.-]+/u;
const HOST_ENDING = /[\p{L}\p{N}-]\.\p{L}{2}/u;
const MAY_NAME_A_SITE = /\S[.:/\\@。．｡]\S|\p{Cf}/u;
const PLACE_IN_PATH = /^\/maps\/(?:place|search)\/([^/@]+)/;

/** Takes out what only tells a site where its visitor came from. Everything else stays. */
export function removeTracking(address: string): string {
  if (!TRACKING_IN_ADDRESS.test(address) || !URL.canParse(address)) return address;
  const [beforeHash = "", ...hash] = address.split("#");
  const [page = "", ...query] = beforeHash.split("?");
  const kept = query
    .join("?")
    .split("&")
    .filter((part) => !TRACKING_KEY.test(part.split("=")[0] ?? ""));
  const search = kept.length > 0 ? `?${kept.join("&")}` : "";
  return [page + search, ...hash].join("#");
}

const dropWww = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** The site an address leads to. */
export function readHost(address: string): string {
  return URL.canParse(address) ? dropWww(new URL(address).hostname) : address;
}

/** The sites that some words mention, with or without the rest of an address. */
function listNamedHosts(words: string): ReadonlyArray<string> {
  return words
    .split(NOT_IN_HOST)
    .map((word) => word.split(".").filter(Boolean).join("."))
    .filter((word) => HOST_ENDING.test(word))
    .map(dropWww);
}

/** Whether words could be taken for another address than the one they open. */
export function namesOtherSite(words: string, address: string): boolean {
  if (!MAY_NAME_A_SITE.test(words)) return false;
  const named = listNamedHosts(words);
  return named.length === 0 || named.some((host) => host !== readHost(address));
}

function decodeWords(text: string): string | undefined {
  try {
    return decodeURIComponent(text.replaceAll("+", " ")).trim();
  } catch {
    return undefined;
  }
}

function isMapsAddress({ hostname, pathname }: URL): boolean {
  if (hostname === APPLE_MAPS_HOST) return true;
  if (!GOOGLE_MAPS_HOST.test(hostname)) return false;
  return hostname.startsWith("maps.") || pathname.startsWith("/maps");
}

/** The words a link to Google Maps or Apple Maps looks a place up with. */
function readMapPlace(address: string): string | undefined {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (url === undefined || !isMapsAddress(url)) return undefined;
  const inPath = PLACE_IN_PATH.exec(url.pathname)?.[1];
  const asked = ["q", "query", "address"].map((key) => url.searchParams.get(key)).find(Boolean);
  const words = inPath === undefined ? asked?.trim() : decodeWords(inPath);
  if (words === undefined || words === "" || COORDINATES.test(words)) return undefined;
  return listNamedHosts(words).length > 0 ? undefined : words;
}

/** What a link is called when nobody gave it a name: its place, or its address without the start. */
export function nameAddress(address: string): string {
  const place = readMapPlace(address);
  if (place !== undefined) return place;
  return address.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "");
}
