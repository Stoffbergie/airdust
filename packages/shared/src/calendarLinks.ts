import type { CalendarEventView } from "@airdust/contracts";

const WEB_LINK_RE = /https?:\/\/[^\s<>()"'[\]]+/gi;
const LINK_IN_WORDS_RE = /https?:\/\/(?:&amp;|__;|\([^\s()<>;]*\)|[^\s<>()"'[\];])+/gi;
const ONLY_LINK_RE = /^\s*https?:\/\/[^\s<>"]+\s*$/i;
const PROOFPOINT_RE = /^https:\/\/urldefense\.com\/v3\/__(.+?)__;/i;
const SAFE_LINKS_HOST_RE = /(?:^|\.)safelinks\.protection\.outlook\.(?:com|us)$/;
const TEAMS_SAFE_LINKS_RE =
  /^(?:[a-z0-9-]+\.)+(?:office\.net|live\.net|microsoft\.(?:com|us)|static\.microsoft)\/.*\/atp-safelinks\.html$/;

const TEAMS_HOST_RE =
  /^(?:teams\.(?:microsoft\.com|live\.com|cloud\.microsoft)|(?:gov|dod)\.teams\.microsoft\.us)$/;
const TEAMS_CALL_RE = /(?:\/|%2f)(?:l(?:\/|%2f)meetup-join|meet)(?:\/|%2f)/i;

/** Which paths of a service join a call. The rest are its help, settings or messages. */
const CALL_SERVICES: ReadonlyArray<{ readonly host: RegExp; readonly path: RegExp }> = [
  { host: /^(?:[a-z0-9-]+\.)?zoom(?:gov)?\.(?:us|com)$/, path: /^\/(?:j|my|s|w|wc)\/./ },
  { host: /^meet\.google\.com$/, path: /^\/(?!(?:landing|new)(?:\/|$))./ },
  { host: /^(?!(?:www|help)\.)[a-z0-9-]+\.webex\.com$/, path: /^\/(?!.*globalcallin)./ },
  { host: /^app\.slack\.com$/, path: /^\/huddle\/./ },
  { host: /^facetime\.apple\.com$/, path: /^\/join/ },
  { host: /^(?:app\.)?whereby\.com$/, path: /^\/./ },
];

function parseUrl(text: string): URL | undefined {
  return URL.canParse(text) ? new URL(text) : undefined;
}

/** Reads the address behind a link that a mail filter has wrapped in one of its own. */
function unwrapLink(link: string): string {
  const proofpointTarget = PROOFPOINT_RE.exec(link)?.[1];
  if (proofpointTarget !== undefined) return proofpointTarget;
  const url = parseUrl(link);
  const isSafeLink =
    url !== undefined &&
    (SAFE_LINKS_HOST_RE.test(url.hostname) ||
      TEAMS_SAFE_LINKS_RE.test(url.hostname + url.pathname));
  return isSafeLink ? (url.searchParams.get("url") ?? link) : link;
}

/** Teams also names the call after a `#` or inside a query, in the links of its web client. */
function joinsCall(link: string): boolean {
  const url = parseUrl(link);
  if (url === undefined || !/^https?:$/.test(url.protocol)) return false;
  if (TEAMS_HOST_RE.test(url.hostname)) {
    return TEAMS_CALL_RE.test(url.pathname + url.search + url.hash);
  }
  return CALL_SERVICES.some(
    (service) => service.host.test(url.hostname) && service.path.test(url.pathname),
  );
}

function listLinks(text: string): Array<string> {
  const links = ONLY_LINK_RE.test(text) ? [text.trim()] : (text.match(WEB_LINK_RE) ?? []);
  return links.map((link) => link.replaceAll("&amp;", "&").replace(/[.,;:!?]+$/, ""));
}

/**
 * Leaves the words of a text and takes every web link out. A semicolon ends a link, except in
 * `&amp;` and where a mail filter wrote one of its own.
 */
export function removeLinks(text: string): string {
  return text.replaceAll(LINK_IN_WORDS_RE, "").replaceAll(/<\s*>|\(\s*\)|\[\s*\]/g, "");
}

/** Finds the first call link. A wrapped one stays wrapped, so the mail filter still checks it. */
function findCallLink(text = ""): string | undefined {
  return listLinks(text).find((link) => joinsCall(unwrapLink(link)));
}

type CallLinkSource = Pick<
  CalendarEventView,
  "joinUrl" | "locationName" | "description" | "isCancelled"
>;

/** Whether a text is nothing but the web address of a video call. */
export function isVideoCallUrl(text: string | undefined): text is string {
  return ONLY_LINK_RE.test(text ?? "") && findCallLink(text) !== undefined;
}

/** The link that joins the call of an event, from its link, location or notes. None once cancelled. */
export function findVideoCallUrl(ev: CallLinkSource): string | undefined {
  if (ev.isCancelled) return undefined;
  return findCallLink(ev.joinUrl) ?? findCallLink(ev.locationName) ?? findCallLink(ev.description);
}

/** The chat app that holds the call behind a link, when it is one Airdust knows. */
export function findCallApp(joinUrl: string | undefined): "teams" | "slack" | undefined {
  const host = parseUrl(unwrapLink(joinUrl ?? ""))?.hostname ?? "";
  if (TEAMS_HOST_RE.test(host)) return "teams";
  return host === "app.slack.com" ? "slack" : undefined;
}

/** Whether the location of an event is nothing but the link that Join opens, or opened before. */
export function isJoinLinkLocation(ev: CallLinkSource): boolean {
  const joinUrl = findVideoCallUrl({ ...ev, isCancelled: false });
  return isVideoCallUrl(ev.locationName) && findCallLink(ev.locationName) === joinUrl;
}

/** Whether a text is a web or mail address that can be opened. */
export function isLink(text: string | undefined): text is string {
  return /^(?:https?:\/\/|mailto:)/i.test(text ?? "");
}
