// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off
import * as NodeDnsPromises from "node:dns/promises";
import type * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

interface CachedIcon {
  readonly contentType: string;
  readonly bytes: Buffer;
  readonly expiresAt: number;
}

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

const MAX_CACHE = 500;
const MAX_ICON_BYTES = 262_144;
const POSITIVE_TTL_MS = 24 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 30 * 60 * 1000;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

const iconCache = new Map<string, CachedIcon | { readonly expiresAt: number }>();
const inflight = new Map<string, Promise<CachedIcon | null>>();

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
  const parts = host.split(".");
  const registrable =
    parts.length >= 3 && (parts[parts.length - 1]?.length ?? 0) === 2
      ? parts.slice(-3).join(".")
      : parts.slice(-2).join(".");
  if (PUBLIC_PROVIDERS.has(host) || PUBLIC_PROVIDERS.has(registrable)) return null;
  return host;
}

const PRIVATE_V4_RANGES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 255],
  [10, 10, 0, 255],
  [100, 100, 64, 127],
  [127, 127, 0, 255],
  [169, 169, 254, 254],
  [172, 172, 16, 31],
  [192, 192, 168, 168],
  [224, 255, 0, 255],
];

function isPrivateIpv4(ip: string): boolean {
  const octets = ip.split(".").map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a = 0, b = 0] = octets;
  return PRIVATE_V4_RANGES.some(
    ([aMin, aMax, bMin, bMax]) => a >= aMin && a <= aMax && b >= bMin && b <= bMax,
  );
}

function isPrivateIp(ip: string): boolean {
  const version = NodeNet.isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version !== 6) return true;
  const lower = ip.toLowerCase();
  const privatePrefixes = ["fc", "fd", "fe80:", "::ffff:"];
  return lower === "::1" || lower === "::" || privatePrefixes.some((p) => lower.startsWith(p));
}

async function resolvesToPublicIp(host: string): Promise<boolean> {
  try {
    const records = await NodeDnsPromises.lookup(host, { all: true });
    return records.length > 0 && records.every((r) => !isPrivateIp(r.address));
  } catch {
    return false;
  }
}

const IMAGE_SIGNATURES: ReadonlyArray<{
  readonly mime: string;
  readonly bytes: ReadonlyArray<number>;
  readonly tag8?: string;
}> = [
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/gif", bytes: [0x47, 0x49, 0x46, 0x38] },
  { mime: "image/webp", bytes: [0x52, 0x49, 0x46, 0x46], tag8: "WEBP" },
  { mime: "image/x-icon", bytes: [0x00, 0x00, 0x01, 0x00] },
];

function sniffRasterImage(bytes: Buffer): string | null {
  if (bytes.length < 16) return null;
  for (const sig of IMAGE_SIGNATURES) {
    const matches = sig.bytes.every((val, idx) => bytes[idx] === val);
    if (!matches) continue;
    if (sig.tag8 !== undefined && bytes.subarray(8, 12).toString("ascii") !== sig.tag8) continue;
    return sig.mime;
  }
  return null;
}

function resolveAllowedRedirect(
  resp: Response,
  currentUrl: string,
  allowGoogleRedirects: boolean,
): string | null {
  if (!allowGoogleRedirects || resp.status < 300 || resp.status >= 400) return null;
  const location = resp.headers.get("location");
  if (location === null) return null;
  const nextUrl = new URL(location, currentUrl);
  const host = nextUrl.hostname.toLowerCase();
  const allowed =
    host === "www.google.com" || host === "google.com" || host.endsWith(".gstatic.com");
  return nextUrl.protocol === "https:" && allowed ? nextUrl.toString() : null;
}

async function readBoundedBody(resp: Response): Promise<Buffer | null> {
  if (resp.body === null) return null;
  const reader = resp.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > MAX_ICON_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return total > 0 ? Buffer.concat(chunks) : null;
  } catch {
    return null;
  }
}

async function decodeIconResponse(resp: Response): Promise<CachedIcon | null> {
  if (!resp.ok) return null;
  const declared = Number(resp.headers.get("content-length") ?? "0");
  if (declared > MAX_ICON_BYTES) return null;
  const raw = await readBoundedBody(resp);
  if (raw === null) return null;
  const contentType = sniffRasterImage(raw);
  if (contentType === null) return null;
  return { contentType, bytes: raw, expiresAt: Date.now() + POSITIVE_TTL_MS };
}

async function fetchImageCandidate(
  url: string,
  allowGoogleRedirects = false,
): Promise<CachedIcon | null> {
  try {
    let currentUrl = url;
    for (let hop = 0; hop < 3; hop += 1) {
      const resp = await fetch(currentUrl, {
        redirect: "manual",
        signal: AbortSignal.timeout(3500),
        headers: {
          accept: "image/png,image/webp,image/jpeg,image/x-icon,image/*;q=0.8",
          "user-agent": "Airdust/0.2",
        },
      });
      const redirected = resolveAllowedRedirect(resp, currentUrl, allowGoogleRedirects);
      if (redirected !== null) {
        currentUrl = redirected;
        continue;
      }
      return await decodeIconResponse(resp);
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveDomainIcon(domain: string): Promise<CachedIcon | null> {
  if (await resolvesToPublicIp(domain)) {
    const direct = await fetchImageCandidate(`https://${domain}/apple-touch-icon.png`);
    if (direct !== null) return direct;
  }
  const fallback = await fetchImageCandidate(
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
    true,
  );
  return fallback !== null && fallback.bytes.length >= 256 ? fallback : null;
}

function storeCache(domain: string, icon: CachedIcon | null): void {
  if (iconCache.size >= MAX_CACHE) {
    const oldest = iconCache.keys().next().value;
    if (oldest !== undefined) iconCache.delete(oldest);
  }
  iconCache.set(domain, icon ?? { expiresAt: Date.now() + NEGATIVE_TTL_MS });
}

async function loadCachedDomainIcon(domain: string): Promise<CachedIcon | null> {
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

function writeIconResponse(res: NodeHttp.ServerResponse, icon: CachedIcon | null): void {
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

/** Serves a verified, SSRF-safe cached sender domain raster icon or 204 when unavailable. */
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
