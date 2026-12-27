// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import type * as NodeHttp from "node:http";

import { type CachedSenderIcon, fetchPinnedIconCandidate } from "./senderIconFetch.ts";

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

const SHARED_ENDINGS = new Set(["ac", "co", "com", "edu", "go", "gov", "ne", "net", "or", "org"]);

const MAX_CACHE = 500;
const NEGATIVE_TTL_MS = 30 * 60 * 1000;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

const iconCache = new Map<string, CachedSenderIcon | { readonly expiresAt: number }>();
const inflight = new Map<string, Promise<CachedSenderIcon | null>>();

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

async function fetchDomainIcon(domain: string): Promise<CachedSenderIcon | null> {
  const direct = await fetchPinnedIconCandidate(`https://${domain}/apple-touch-icon.png`);
  if (direct !== null) return direct;
  const fallback = await fetchPinnedIconCandidate(
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
    true,
  );
  return fallback !== null && fallback.bytes.length >= 256 ? fallback : null;
}

async function resolveDomainIcon(domain: string): Promise<CachedSenderIcon | null> {
  const icon = await fetchDomainIcon(domain);
  const companyDomain = toCompanyDomain(domain);
  return icon ?? (companyDomain === domain ? null : fetchDomainIcon(companyDomain));
}

function storeCache(domain: string, icon: CachedSenderIcon | null): void {
  if (iconCache.size >= MAX_CACHE) {
    const oldest = iconCache.keys().next().value;
    if (oldest !== undefined) iconCache.delete(oldest);
  }
  iconCache.set(domain, icon ?? { expiresAt: Date.now() + NEGATIVE_TTL_MS });
}

async function loadCachedDomainIcon(domain: string): Promise<CachedSenderIcon | null> {
  const hit = iconCache.get(domain);
  if (hit !== undefined && hit.expiresAt > Date.now()) {
    return "bytes" in hit ? hit : null;
  }
  const existing = inflight.get(domain);
  if (existing !== undefined) return existing;
  const promise = resolveDomainIcon(domain)
    .then((icon) => {
      storeCache(domain, icon);
      return icon;
    })
    .finally(() => {
      inflight.delete(domain);
    });
  inflight.set(domain, promise);
  return promise;
}

/** Sends a small picture the window can only show, or an empty answer when there is none. */
export function writeIconResponse(
  res: NodeHttp.ServerResponse,
  icon: Pick<CachedSenderIcon, "contentType" | "bytes"> | null,
): void {
  if (res.writableEnded) return;
  if (icon === null) {
    res.writeHead(204, { "cache-control": "private, max-age=1800" });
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
  parsedUrl: URL,
  res: NodeHttp.ServerResponse,
): Promise<void> {
  const address = parsedUrl.searchParams.get("address") ?? "";
  const domain = extractDomain(address);
  if (domain === null) {
    writeIconResponse(res, null);
    return;
  }
  const icon = await loadCachedDomainIcon(domain);
  writeIconResponse(res, icon);
}
