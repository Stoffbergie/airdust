// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import type * as NodeHttp from "node:http";

import {
  EVERYBODY,
  keepFile,
  type KeptFilePlace,
  type KeptFilesSource,
  mayKeepFiles,
  openKeptFile,
  readKeptFile,
  readKeptFileClearCount,
} from "../files/store/keptFiles.ts";
import {
  type CachedSenderIcon,
  fetchPinnedIconCandidate,
  type IconAnswer,
  isIcon,
  leadsTo,
} from "./senderIconFetch.ts";

const PUBLIC_PROVIDERS = new Set([
  "aol.com",
  "fastmail.com",
  "fastmail.fm",
  "gmail.com",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "googlemail.com",
  "hey.com",
  "hotmail.com",
  "hushmail.com",
  "icloud.com",
  "live.com",
  "mac.com",
  "mail.com",
  "me.com",
  "msn.com",
  "outlook.com",
  "pm.me",
  "proton.me",
  "protonmail.com",
  "rocketmail.com",
  "tuta.io",
  "tutanota.com",
  "yahoo.com",
  "yandex.com",
  "ymail.com",
]);

/**
 * Sites with pages of many people and companies, whose icon says nothing about one of them, and the
 * domains they send their own mail from.
 */
const PROFILE_SITES = new Set([
  "facebook.com",
  "facebookmail.com",
  "fbworkmail.com",
  "github.com",
  "gitlab.com",
  "instagram.com",
  "linkedin.com",
  "linktr.ee",
  "medium.com",
  "metamail.com",
  "twitter.com",
  "x.com",
  "youtube.com",
]);

const SHARED_ENDINGS = new Set(["ac", "co", "com", "edu", "go", "gov", "ne", "net", "or", "org"]);

const MAX_CACHE = 500;
const READ_AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const TRY_AGAIN_AFTER_MS = 30 * 60 * 1000;
const NO_ICON_FOR_MS = 24 * 60 * 60 * 1000;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

interface MissingIcon {
  readonly answer: "none" | "unanswered";
  readonly expiresAt: number;
}

const iconCache = new Map<string, CachedSenderIcon | MissingIcon>();
const inflight = new Map<string, Promise<IconAnswer>>();
let wereFilesKept: boolean | undefined;

/** Forgets icons fetched while files were not kept, so they are kept from now on. */
function forgetIconsOnSwitch(source: KeptFilesSource): void {
  const areFilesKept = mayKeepFiles(source);
  if (areFilesKept !== wereFilesKept) iconCache.clear();
  wereFilesKept = areFilesKept;
}

function extractDomain(address: string): string | null {
  const at = address.lastIndexOf("@");
  if (at <= 0) return null;
  const host = address
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
  if (!DOMAIN_RE.test(host) || host.endsWith(".local") || host.endsWith(".internal")) {
    return null;
  }
  if (PUBLIC_PROVIDERS.has(host) || PUBLIC_PROVIDERS.has(toCompanyDomain(host))) return null;
  return host;
}

/** Leaves out the part that only sends mail, such as `email.` in `email.apple.com`. */
function toCompanyDomain(host: string): string {
  const parts = host.split(".");
  const hasSharedEnding = parts.at(-1)?.length === 2 && SHARED_ENDINGS.has(parts.at(-2) ?? "");
  return parts.slice(hasSharedEnding ? -3 : -2).join(".");
}

/** Keeps a miss open for a soon retry when an earlier source did not answer. */
function settleMiss(earlier: "none" | "unanswered", answer: IconAnswer): IconAnswer {
  return answer === "none" ? earlier : answer;
}

/** Whether a domain only passes visitors on to somebody's page on another site. */
function isProfileLink(domain: string): Promise<boolean> {
  if (PROFILE_SITES.has(toCompanyDomain(domain))) return Promise.resolve(false);
  return leadsTo(domain, (host) => PROFILE_SITES.has(toCompanyDomain(host)));
}

async function fetchDomainIcon(domain: string): Promise<IconAnswer> {
  const direct = await fetchPinnedIconCandidate(`https://${domain}/apple-touch-icon.png`);
  if (isIcon(direct)) return direct;
  if (await isProfileLink(domain)) return "none";
  const fallback = await fetchPinnedIconCandidate(
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
    true,
  );
  const isTooSmall = isIcon(fallback) && fallback.bytes.length < 256;
  return settleMiss(direct, isTooSmall ? "none" : fallback);
}

async function resolveDomainIcon(domain: string): Promise<IconAnswer> {
  const icon = await fetchDomainIcon(domain);
  const companyDomain = toCompanyDomain(domain);
  if (isIcon(icon) || companyDomain === domain) return icon;
  return settleMiss(icon, await fetchDomainIcon(companyDomain));
}

function storeCache(domain: string, icon: IconAnswer): void {
  if (!iconCache.has(domain) && iconCache.size >= MAX_CACHE) {
    const oldest = iconCache.keys().next().value;
    if (oldest !== undefined) iconCache.delete(oldest);
  }
  const waitMs = icon === "none" ? NO_ICON_FOR_MS : TRY_AGAIN_AFTER_MS;
  iconCache.set(domain, isIcon(icon) ? icon : { answer: icon, expiresAt: Date.now() + waitMs });
}

/** Has icons that nobody answered for, or not yet, asked for again once there is a connection. */
export function forgetUnansweredIcons(): void {
  inflight.clear();
  for (const [domain, icon] of iconCache) {
    if ("answer" in icon && icon.answer === "unanswered") iconCache.delete(domain);
  }
}

async function readKeptIcon(place: KeptFilePlace) {
  const kept = await openKeptFile(place);
  if (kept === undefined) return undefined;
  const bytes = await readKeptFile(kept).catch(() => undefined);
  return bytes && { contentType: kept.mimeType, bytes, keptAtMs: kept.keptAtMs };
}

async function fetchAndKeepIcon(place: KeptFilePlace, domain: string): Promise<IconAnswer> {
  const clearCount = readKeptFileClearCount(place);
  const icon = await resolveDomainIcon(domain);
  if (!isIcon(icon)) return icon;
  const { contentType: mimeType, bytes } = icon;
  await keepFile(place, { filename: "icon", mimeType, bytes }, clearCount);
  return icon;
}

/** Finds the icon kept on this Mac, and looks for a newer one behind it when it is old. */
async function findDomainIcon(source: KeptFilesSource, domain: string): Promise<IconAnswer> {
  const place = { source, owner: EVERYBODY, name: `logo ${domain}` };
  const kept = await readKeptIcon(place);
  if (kept === undefined) return fetchAndKeepIcon(place, domain);
  const readAgainAtMs = kept.keptAtMs + READ_AGAIN_AFTER_MS;
  const isOld = readAgainAtMs < Date.now();
  if (isOld) {
    void fetchAndKeepIcon(place, domain).then((icon) => {
      if (isIcon(icon)) storeCache(domain, icon);
      const cached = iconCache.get(domain);
      const isStillShown = cached !== undefined && "bytes" in cached && cached.bytes === kept.bytes;
      if (icon === "none" && isStillShown) {
        storeCache(domain, { ...cached, expiresAt: Date.now() + NO_ICON_FOR_MS });
      }
    });
  }
  return { ...kept, expiresAt: isOld ? Date.now() + TRY_AGAIN_AFTER_MS : readAgainAtMs };
}

async function loadCachedDomainIcon(source: KeptFilesSource, domain: string): Promise<IconAnswer> {
  forgetIconsOnSwitch(source);
  const hit = iconCache.get(domain);
  if (hit !== undefined && hit.expiresAt > Date.now()) {
    return "answer" in hit ? hit.answer : hit;
  }
  const existing = inflight.get(domain);
  if (existing !== undefined) return existing;
  const promise = findDomainIcon(source, domain)
    .then((icon) => {
      if (inflight.get(domain) === promise) storeCache(domain, icon);
      return icon;
    })
    .finally(() => {
      if (inflight.get(domain) === promise) inflight.delete(domain);
    });
  inflight.set(domain, promise);
  return promise;
}

/** Sends a small picture the window can only show, or an empty answer when there is none. */
export function writeIconResponse(
  res: NodeHttp.ServerResponse,
  icon: Pick<CachedSenderIcon, "contentType" | "bytes"> | "none" | "unanswered",
): void {
  if (res.writableEnded) return;
  if (typeof icon === "string") {
    const cacheControl = icon === "none" ? "private, max-age=1800" : "no-store";
    res.writeHead(204, { "cache-control": cacheControl });
    res.end();
    return;
  }
  res.writeHead(200, {
    "content-type": icon.contentType,
    "content-length": String(icon.bytes.length),
    "content-security-policy": "default-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
    "cache-control": "private, max-age=86400",
  });
  res.end(icon.bytes);
}

/** Serves a verified, DNS-pinned SSRF-safe cached sender domain raster icon or 204 when unavailable. */
export async function serveSenderIconHttpRequest(
  source: KeptFilesSource,
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  const address = parsedUrl.searchParams.get("address") ?? "";
  const domain = extractDomain(address);
  if (domain === null) {
    writeIconResponse(res, "none");
    return;
  }
  const icon = await loadCachedDomainIcon(source, domain);
  writeIconResponse(res, icon);
}
