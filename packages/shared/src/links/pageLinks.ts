import type { ChatBodyBlock } from "@airdust/contracts";

import { isVideoCallUrl } from "../calendar/calendarLinks.ts";
import { tidyMessage } from "../chat/tidyMessage.ts";
import { decodeWords, isMapsAddress, removeTracking } from "./webAddressNames.ts";

const OWN_NETWORK =
  /(?:^|\.)(?:local|localhost|internal|intranet|lan|home|corp|private|arpa|test|invalid)$/i;
const ENDS_IN_LETTERS = /\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i;
const ONLY_FOR_READER =
  /(?:^|[^a-z])(?:log-?(?:in|on|out)|sign-?(?:in|up|on|out)|sso|oauth2?|auth|passwords?|reset|recover|verify|verification|confirm|confirmation|activate|activation|approve|accept|decline|rsvp|invites?|invitations?|join|magic|unsubscribe|opt-?out|preferences|pay|payments?|checkout|cart|orders?|invoices?|billing|accounts?|sessions?|tokens?|otp|delete|cancel)(?:[^a-z]|$)/i;
const SECRET_NAME = /token|key|code|sig|pass|pwd|otp|secret|auth|ticket|session|hash|invite/i;
const LONG_SECRET = /[a-z0-9]{24,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
const SHARES_IN_PRIVATE =
  /^(?:chat\.whatsapp\.com|t\.me\/(?:\+[^/]*|joinchat)|discord\.gg|photos\.(?:app\.goo\.gl|google\.com)|(?:docs|drive)\.google\.com|forms\.gle|(?:\w+\.)?(?:icloud|dropbox|box|wetransfer)\.com|1drv\.ms|onedrive\.live\.com|[\w-]+\.sharepoint\.com|we\.tl)(?:\/|$)/i;

/** Whether an address is on the open internet, judged by its name alone. */
export function isOpenSite({ protocol, hostname, port, username, password }: URL): boolean {
  const isPlain = port === "" && username === "" && password === "";
  return (
    protocol === "https:" &&
    isPlain &&
    ENDS_IN_LETTERS.test(hostname) &&
    !OWN_NETWORK.test(hostname)
  );
}

/**
 * Whether anyone may visit an address without anything happening. Not one that signs in, pays,
 * confirms or unsubscribes, nor one that only its reader was given.
 */
export function isPublicPage(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  if (!isOpenSite(url) || isMapsAddress(url) || isVideoCallUrl(address)) return false;
  const written = `${url.hostname}${url.pathname}${url.search}`;
  const words = decodeWords(written) ?? written;
  const hasSecret = [...url.searchParams.keys()].some((name) => SECRET_NAME.test(name));
  if (SHARES_IN_PRIVATE.test(written.replace(/^www\./, ""))) return false;
  return !hasSecret && !ONLY_FOR_READER.test(words) && !LONG_SECRET.test(words);
}

/** The page an address is on, whatever part of it the address points at. */
export const dropHash = (address: string) => address.replace(/#.*$/s, "");

/** Tells addresses apart, however they are written. */
export const toAddressKey = (address: string) =>
  removeTracking(URL.canParse(address) ? new URL(address).href : address).replace(/\/$/, "");

/** Tells pages apart, whatever part of one an address points at. */
export const toPageKey = (address: string) => toAddressKey(dropHash(address));

/** A web address in a message, with the words that open it. */
interface WrittenLink {
  readonly url: string;
  readonly words: string;
}

/** The web addresses the words of a message link to, in their order. What it quotes is left out. */
export function listWrittenLinks(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<WrittenLink> {
  const mayHaveLink = ({ kind, spans }: ChatBodyBlock) =>
    kind !== "quote" && spans.some(({ text, href }) => /https?:\/\//i.test(href ?? text));
  const links: Array<WrittenLink> = [];
  const parts = blocks
    .filter(mayHaveLink)
    .map((block) => (block.kind === "table" ? { ...block, kind: "text" as const } : block));
  for (const { spans } of tidyMessage(parts)) {
    let openUrl: string | undefined;
    for (const { href, text } of spans) {
      const url = href !== undefined && /^https?:/i.test(href) ? href : undefined;
      if (url !== undefined) {
        const words = url === openUrl ? `${links.pop()?.words ?? ""}${text}` : text;
        links.push({ url, words });
      }
      openUrl = url;
    }
  }
  return links;
}

/** The public pages the words of a message link to, each once. What it quotes is left out. */
export function listPageLinks(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<string> {
  const pages = listWrittenLinks(blocks).filter(({ url }) => isPublicPage(url));
  return [...new Map(pages.map(({ url }) => [dropHash(url), url])).values()];
}
