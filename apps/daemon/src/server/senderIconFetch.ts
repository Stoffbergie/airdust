// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeDnsPromises from "node:dns/promises";
import type * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";

/** Verified raster icon bytes ready to cache and serve. */
export interface CachedSenderIcon {
  readonly contentType: string;
  readonly bytes: Buffer;
  readonly expiresAt: number;
}

interface PinnedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

type FetchStepResult =
  | { readonly kind: "icon"; readonly icon: CachedSenderIcon }
  | { readonly kind: "redirect"; readonly location: string }
  | { readonly kind: "miss" };

const MAX_ICON_BYTES = 262_144;
const POSITIVE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 3500;

const PRIVATE_V4_RANGES: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0, 0, 255],
  [10, 10, 0, 255],
  [100, 100, 64, 127],
  [127, 127, 0, 255],
  [169, 169, 254, 254],
  [172, 172, 16, 31],
  [192, 192, 168, 168],
  [198, 198, 18, 19],
  [224, 255, 0, 255],
];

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
  const privatePrefixes = ["fc", "fd", "fe8", "fe9", "fea", "feb", "ff", "::ffff:"];
  return lower === "::1" || lower === "::" || privatePrefixes.some((p) => lower.startsWith(p));
}

async function resolvePublicAddress(host: string): Promise<PinnedAddress | null> {
  if (NodeNet.isIP(host) !== 0) return null;
  try {
    const records = await NodeDnsPromises.lookup(host, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      return null;
    }
    const preferred = records.find((r) => r.family === 4) ?? records[0];
    if (preferred === undefined) return null;
    return { address: preferred.address, family: preferred.family === 6 ? 6 : 4 };
  } catch {
    return null;
  }
}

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
  location: string,
  currentUrl: string,
  allowGoogleRedirects: boolean,
): string | null {
  if (!allowGoogleRedirects) return null;
  const nextUrl = new URL(location, currentUrl);
  const host = nextUrl.hostname.toLowerCase();
  const allowed =
    host === "www.google.com" || host === "google.com" || host.endsWith(".gstatic.com");
  return nextUrl.protocol === "https:" && allowed ? nextUrl.toString() : null;
}

function createPinnedLookup(
  pinned: PinnedAddress,
): NonNullable<NodeHttps.RequestOptions["lookup"]> {
  return (_hostname, options, callback) => {
    if (typeof options === "object" && options.all === true) {
      callback(null, [{ address: pinned.address, family: pinned.family }]);
      return;
    }
    callback(null, pinned.address, pinned.family);
  };
}

function readPinnedResponse(
  res: NodeHttp.IncomingMessage,
  req: NodeHttp.ClientRequest,
  done: (result: FetchStepResult) => void,
): void {
  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400 && typeof res.headers.location === "string") {
    res.resume();
    done({ kind: "redirect", location: res.headers.location });
    return;
  }
  if (status !== 200) {
    res.resume();
    done({ kind: "miss" });
    return;
  }
  const declared = Number(res.headers["content-length"] ?? "0");
  if (declared > MAX_ICON_BYTES) {
    res.destroy();
    req.destroy();
    done({ kind: "miss" });
    return;
  }
  const chunks: Array<Buffer> = [];
  let total = 0;
  res.on("data", (chunk: Buffer) => {
    total += chunk.byteLength;
    if (total > MAX_ICON_BYTES) {
      res.destroy();
      req.destroy();
      done({ kind: "miss" });
      return;
    }
    chunks.push(chunk);
  });
  res.on("end", () => {
    const raw = Buffer.concat(chunks);
    const contentType = sniffRasterImage(raw);
    done(
      contentType === null
        ? { kind: "miss" }
        : {
            kind: "icon",
            icon: { contentType, bytes: raw, expiresAt: Date.now() + POSITIVE_TTL_MS },
          },
    );
  });
  res.on("error", () => done({ kind: "miss" }));
}

function fetchPinnedHttps(parsed: URL, pinned: PinnedAddress): Promise<FetchStepResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: FetchStepResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const req = NodeHttps.request(
      {
        hostname: parsed.hostname,
        port: parsed.port.length > 0 ? Number(parsed.port) : 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: "GET",
        servername: parsed.hostname,
        agent: false,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        lookup: createPinnedLookup(pinned),
        headers: {
          accept: "image/png,image/webp,image/jpeg,image/x-icon,image/*;q=0.8",
          "user-agent": "Airdust/0.2",
        },
      },
      (res) => readPinnedResponse(res, req, finish),
    );
    req.setTimeout(FETCH_TIMEOUT_MS, () => {
      req.destroy();
      finish({ kind: "miss" });
    });
    req.on("error", () => finish({ kind: "miss" }));
    req.end();
  });
}

/** Fetches a verified raster icon over DNS-pinned HTTPS with strict private-IP blocking. */
export async function fetchPinnedIconCandidate(
  url: string,
  allowGoogleRedirects = false,
): Promise<CachedSenderIcon | null> {
  try {
    let currentUrl = url;
    for (let hop = 0; hop < 3; hop += 1) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== "https:") return null;
      const pinned = await resolvePublicAddress(parsed.hostname);
      if (pinned === null) return null;
      const step = await fetchPinnedHttps(parsed, pinned);
      if (step.kind === "icon") return step.icon;
      if (step.kind === "redirect") {
        const nextUrl = resolveAllowedRedirect(step.location, currentUrl, allowGoogleRedirects);
        if (nextUrl === null) return null;
        currentUrl = nextUrl;
        continue;
      }
      return null;
    }
    return null;
  } catch {
    return null;
  }
}
