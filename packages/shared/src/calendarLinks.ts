import type { CalendarEventView } from "@airdust/contracts";

const WEB_LINK_RE = /https?:\/\/[^\s<>()"'[\]]+/gi;
const PROOFPOINT_RE = /^https:\/\/urldefense\.com\/v3\/__(.+?)__;/i;
const SAFE_LINKS_HOST_RE = /(?:^|\.)safelinks\.protection\.outlook\.(?:com|us)$/;
const TEAMS_SAFE_LINKS_PATH_RE = /\/atp-safelinks\.html$/;

/** Which addresses of a service join a call. The rest are its help, settings or messages. */
const CALL_SERVICES: ReadonlyArray<{ readonly host: RegExp; readonly address: RegExp }> = [
  {
    host: /^(?:teams\.(?:microsoft\.com|live\.com|cloud\.microsoft)|(?:gov|dod)\.teams\.microsoft\.us)$/,
    address: /(?:\/|%2f)(?:l(?:\/|%2f)meetup-join|meet)(?:\/|%2f)/i,
  },
  { host: /^(?:[a-z0-9-]+\.)?zoom(?:gov)?\.(?:us|com)$/, address: /^\/(?:j|my|s|w|wc)\/./ },
  { host: /^meet\.google\.com$/, address: /^\/(?!landing|new\b)./ },
  { host: /^(?!(?:www|help)\.)[a-z0-9-]+\.webex\.com$/, address: /^\/(?!.*globalcallin)./ },
  { host: /^app\.slack\.com$/, address: /^\/huddle\/./ },
  { host: /^facetime\.apple\.com$/, address: /^\/join/ },
  { host: /^(?:app\.)?whereby\.com$/, address: /^\/./ },
];

function parseUrl(text: string): URL | undefined {
  return URL.canParse(text) ? new URL(text) : undefined;
}

/**
 * Reads the address behind a link that a mail filter has wrapped in one of its own. Proofpoint
 * writes some characters as `*`, so such an address only opens through the wrapped link.
 */
function unwrapLink(link: string): string {
  const proofpointTarget = PROOFPOINT_RE.exec(link)?.[1];
  if (proofpointTarget !== undefined) return proofpointTarget;
  const url = parseUrl(link);
  const isSafeLink =
    url !== undefined &&
    (SAFE_LINKS_HOST_RE.test(url.hostname) || TEAMS_SAFE_LINKS_PATH_RE.test(url.pathname));
  return isSafeLink ? (url.searchParams.get("url") ?? link) : link;
}

function joinsCall(link: string): boolean {
  const url = parseUrl(link);
  if (url === undefined || !/^https?:$/.test(url.protocol)) return false;
  const address = url.pathname + url.search + url.hash;
  return CALL_SERVICES.some(
    (service) => service.host.test(url.hostname) && service.address.test(address),
  );
}

function findCallLink(text: string | undefined): string | undefined {
  for (const [found] of (text ?? "").matchAll(WEB_LINK_RE)) {
    const link = found.replaceAll("&amp;", "&").replace(/[.,;:!?]+$/, "");
    const target = unwrapLink(link);
    if (joinsCall(target)) return target.includes("*") ? link : target;
  }
  return undefined;
}

/** Whether a text is nothing but the web address of a video call. */
export function isVideoCallUrl(text: string | undefined): text is string {
  return /^https?:\/\/\S+$/i.test(text?.trim() ?? "") && findCallLink(text) !== undefined;
}

/** The link that joins the video call of an event, from its link, location or notes. */
export function findVideoCallUrl(
  ev: Pick<CalendarEventView, "joinUrl" | "locationName" | "description">,
): string | undefined {
  return findCallLink(ev.joinUrl) ?? findCallLink(ev.locationName) ?? findCallLink(ev.description);
}

/** Whether a text is a web or mail address that can be opened. */
export function isLink(text: string | undefined): text is string {
  return /^(?:https?:\/\/|mailto:)/i.test(text ?? "");
}
