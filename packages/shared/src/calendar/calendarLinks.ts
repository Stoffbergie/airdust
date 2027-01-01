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
const TEAMS_NAME_RE = /microsoft(?:\s|&nbsp;)+teams/i;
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
export function unwrapLink(link: string): string {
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

/** What tells the invite of Teams from own words about Teams, the surest sign first. */
const INVITE_SIGNS = [
  new RegExp(`${TEAMS_CALL_RE.source}|\\b\\d{3} \\d{3} \\d{3}`, "i"),
  /\bjoin\b/i,
];

/**
 * Finds what Teams wrote in the notes of an event: from one line of underscores up to and including
 * the next one of that length. A shorter one inside it starts how to dial in. Everything around it
 * is the person's own.
 */
export function findJoinText(
  notes: string,
  divider = /_{20,}/g,
): { readonly start: number; readonly end: number } | undefined {
  const lines = [...notes.matchAll(divider)].map((line) => ({
    start: line.index,
    end: line.index + line[0].length,
    length: line[0].replaceAll(/[^_]/g, "").length,
  }));
  const sections = lines.map((line, index) => {
    const later = lines.slice(index + 1);
    const closing = later.find(({ length }) => length === line.length) ?? later[0];
    const text = notes.slice(line.end, closing?.start);
    return { start: line.start, end: closing?.end ?? notes.length, text };
  });
  const invites = sections.filter(({ text }) => TEAMS_NAME_RE.test(text));
  for (const sign of INVITE_SIGNS) {
    const found = invites.findLast(({ text }) => sign.test(text));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Leaves out what Teams wrote in the notes of an event. */
export function removeJoinText(notes: string): string {
  const joinText = findJoinText(notes);
  if (joinText === undefined) return notes;
  const above = notes.slice(0, joinText.start).trimEnd();
  const below = notes.slice(joinText.end).trim();
  return [above, below].filter((part) => part !== "").join("\n");
}

/** Changes the notes of an event and keeps what Teams wrote in them below. */
export function replaceNotes(notes: string, words: string): string {
  const joinText = findJoinText(notes);
  if (joinText === undefined) return words;
  return `${words.trimEnd()}\n\n${notes.slice(joinText.start, joinText.end)}`;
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

const MEETING_PLACE_RE = /^\/l\/meetup-join\/.+[?&]context=/i;
const MEETING_CODE_RE = /^\/meet\/[\da-z-]+/i;

function isWorkMeetingLink(link: string, form: RegExp): boolean {
  const url = parseUrl(link);
  if (url === undefined || !TEAMS_HOST_RE.test(url.hostname)) return false;
  return url.hostname !== "teams.live.com" && form.test(url.pathname + url.search);
}

/**
 * Finds the link with which Airdust itself joins the Teams meeting of an event, which is the one
 * Join shows. A short link has to be looked up, so the long one of the same invite goes first.
 */
export function findTeamsMeetingLink(ev: Partial<CallLinkSource>): string | undefined {
  const texts = [ev.joinUrl, ev.locationName, ev.description];
  const joinLink = unwrapLink(texts.map(findCallLink).find((link) => link !== undefined) ?? "");
  if (isWorkMeetingLink(joinLink, MEETING_PLACE_RE)) return joinLink;
  if (!isWorkMeetingLink(joinLink, MEETING_CODE_RE)) return undefined;
  const notes = ev.description ?? "";
  const invite = findJoinText(notes);
  if (invite === undefined) return joinLink;
  const links = listLinks(notes.slice(invite.start, invite.end)).map(unwrapLink);
  if (!links.includes(joinLink)) return joinLink;
  return links.find((link) => isWorkMeetingLink(link, MEETING_PLACE_RE)) ?? joinLink;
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
