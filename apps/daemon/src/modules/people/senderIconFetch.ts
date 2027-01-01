// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import type * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";

import { sniffRasterImage } from "../files/rasterImage.ts";
import {
  createPinnedLookup,
  type PinnedAddress,
  resolvePublicAddress,
} from "../links/publicAddress.ts";

/** Verified raster icon bytes ready to cache and serve. */
export interface CachedSenderIcon {
  readonly contentType: string;
  readonly bytes: Uint8Array;
  readonly expiresAt: number;
}

/** An icon, or why there is none: the site has none, or it did not say. */
export type IconAnswer = CachedSenderIcon | "none" | "unanswered";

/** Whether an answer is an icon, and not why there is none. */
export function isIcon(answer: IconAnswer): answer is CachedSenderIcon {
  return typeof answer !== "string";
}

type FetchStepResult = IconAnswer | { readonly location: string };

const MAX_ICON_BYTES = 262_144;
const POSITIVE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 3500;
const PICTURE_START_BYTES = 16;
const NO_ANSWER_STATUSES = new Set([408, 425, 429]);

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

function isAnswerAboutIcon(status: number): boolean {
  return status < 500 && !NO_ANSWER_STATUSES.has(status);
}

/** Reads an icon, and ends the download as soon as it turns out to be something else. */
function readPinnedResponse(
  res: NodeHttp.IncomingMessage,
  req: NodeHttp.ClientRequest,
  done: (result: FetchStepResult) => void,
): void {
  const stopWith = (result: FetchStepResult) => {
    done(result);
    req.destroy();
  };
  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400 && typeof res.headers.location === "string") {
    stopWith({ location: res.headers.location });
    return;
  }
  if (status !== 200) {
    stopWith(isAnswerAboutIcon(status) ? "none" : "unanswered");
    return;
  }
  const declared = Number(res.headers["content-length"] ?? "0");
  if (declared > MAX_ICON_BYTES) {
    stopWith("none");
    return;
  }
  let received: Buffer = Buffer.alloc(0);
  res.on("data", (chunk: Buffer) => {
    received = Buffer.concat([received, chunk]);
    const isOther = received.length >= PICTURE_START_BYTES && sniffRasterImage(received) === null;
    if (isOther || received.length > MAX_ICON_BYTES) stopWith("none");
  });
  res.on("end", () => {
    const contentType = sniffRasterImage(received);
    done(
      contentType === null
        ? "none"
        : { contentType, bytes: received, expiresAt: Date.now() + POSITIVE_TTL_MS },
    );
  });
  res.on("error", () => done("unanswered"));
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
          "user-agent": "Airdust/0.3",
        },
      },
      (res) => readPinnedResponse(res, req, finish),
    );
    req.setTimeout(FETCH_TIMEOUT_MS, () => {
      req.destroy();
      finish("unanswered");
    });
    req.on("error", () => finish("unanswered"));
    req.end();
  });
}

/** Follows a site for a few steps, and tells whether it ends at another host for which this holds. */
export async function leadsTo(
  domain: string,
  isDestination: (host: string) => boolean,
): Promise<boolean> {
  try {
    let url = new URL(`https://${domain}/`);
    for (let hop = 0; hop < 3 && url.protocol === "https:"; hop += 1) {
      const pinned = await resolvePublicAddress(url.hostname);
      if (pinned === null) return false;
      const step = await fetchPinnedHttps(url, pinned);
      if (typeof step === "string" || !("location" in step)) return false;
      url = new URL(step.location, url);
      if (isDestination(url.hostname)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Fetches a verified raster icon over DNS-pinned HTTPS with strict private-IP blocking. */
export async function fetchPinnedIconCandidate(
  url: string,
  allowGoogleRedirects = false,
): Promise<IconAnswer> {
  try {
    let currentUrl = url;
    for (let hop = 0; hop < 3; hop += 1) {
      const parsed = new URL(currentUrl);
      if (parsed.protocol !== "https:") return "none";
      const pinned = await resolvePublicAddress(parsed.hostname);
      if (pinned === null) return "unanswered";
      const step = await fetchPinnedHttps(parsed, pinned);
      if (typeof step === "string" || !("location" in step)) return step;
      const nextUrl = resolveAllowedRedirect(step.location, currentUrl, allowGoogleRedirects);
      if (nextUrl === null) return "none";
      currentUrl = nextUrl;
    }
    return "none";
  } catch {
    return "unanswered";
  }
}
