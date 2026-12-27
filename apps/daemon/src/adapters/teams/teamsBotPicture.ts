// @effect-diagnostics globalFetch:off nodeBuiltinImport:off
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeNet from "node:net";

import * as Schema from "effect/Schema";

import type { PersonPicture } from "../../store/personPictures.ts";
import { classifyChatProblem, isNotFound } from "../chatProblem.ts";
import { asRecord, asString } from "../jsonValue.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { isKeptByTeams } from "./teamsMedia.ts";
import { isTrustedTeamsUrl } from "./tokenCrypto.ts";

const BOT_PROFILE_PATH =
  "/beta/users/fetchShortProfile?isMailAddress=false&canBeSmtpAddress=false&enableGuest=true&includeIBBarredUsers=true&includeDisabledAccounts=true&skypeTeamsInfo=true&includeBots=true";
const ICON_FETCH_TIMEOUT_MS = 10_000;
const MAX_PUBLIC_REDIRECTS = 2;
const PRIVATE_IPV4_RE =
  /^(?:0|10|127)\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\.|^192\.168\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
const ICON_URL_KEYS = ["imageUri", "smallImageUrl", "largeImageUrl", "iconUrl"] as const;

/** Signals a transient icon fetch failure that should retry later without clearing cached icons. */
export class TemporaryPictureError extends Schema.TaggedError<TemporaryPictureError>()(
  "TemporaryPictureError",
  {},
) {}

/** Hoisted schema guard for `TemporaryPictureError`. */
export const isTemporaryPictureError = Schema.is(TemporaryPictureError);

export interface BotPictureResult {
  readonly picture: PersonPicture | undefined;
  readonly transientFailure: boolean;
}

function isPrivateIpAddress(address: string): boolean {
  const lower = address.toLowerCase();
  if (NodeNet.isIPv4(lower)) return PRIVATE_IPV4_RE.test(lower);
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("::ffff:")) return PRIVATE_IPV4_RE.test(lower.slice("::ffff:".length));
  return /^(?:fc|fd|fe[89ab])/.test(lower);
}

function isPrivateHost(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (
    clean.length === 0 ||
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal") ||
    /^\d+$/.test(clean)
  ) {
    return true;
  }
  return NodeNet.isIP(clean) !== 0 ? isPrivateIpAddress(clean) : false;
}

function parseSafePublicHttpsUrl(rawUrl: string): URL | undefined {
  const parsed = URL.parse(rawUrl);
  if (parsed === null || parsed.protocol !== "https:") return undefined;
  if (parsed.username.length > 0 || parsed.password.length > 0) return undefined;
  if (parsed.port.length > 0 && parsed.port !== "443") return undefined;
  return isPrivateHost(parsed.hostname.toLowerCase()) ? undefined : parsed;
}

async function resolvesOnlyPublicAddresses(hostname: string): Promise<boolean> {
  const clean = hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (NodeNet.isIP(clean) !== 0) return !isPrivateIpAddress(clean);
  try {
    const records = await NodeDnsPromises.lookup(clean, { all: true });
    return records.length > 0 && records.every((record) => !isPrivateIpAddress(record.address));
  } catch {
    return false;
  }
}

function readIconUrlFromProfile(profile: Record<string, unknown>): string | undefined {
  for (const key of ICON_URL_KEYS) {
    const value = asString(profile[key]).trim();
    if (value.startsWith("https://")) return value;
  }
  return undefined;
}

async function resolveBotIconUrl(
  session: TeamsAuthSession,
  mri: string,
  deps?: TeamsApiDeps,
): Promise<string | undefined> {
  const url = `${session.middleTier}${BOT_PROFILE_PATH}`;
  const response = await requestTeams(
    session,
    { operation: "bot profile", url, method: "POST", body: [mri], signIn: "people" },
    deps,
  );
  const data: unknown = await response.json();
  const list = Array.isArray(data) ? data : asRecord(data)["value"];
  const profiles = Array.isArray(list) ? list.map(asRecord) : [];
  const wanted = mri.toLowerCase();
  const match =
    profiles.find((profile) => asString(profile["mri"]).toLowerCase() === wanted) ?? profiles[0];
  return match === undefined ? undefined : readIconUrlFromProfile(match);
}

function readRedirectTarget(response: Response, current: string): string | undefined {
  const location = response.headers.get("location");
  if (location === null) return undefined;
  return URL.parse(location, current)?.href;
}

async function canFetchPublicTarget(url: string, checkDns: boolean): Promise<boolean> {
  const parsed = parseSafePublicHttpsUrl(url);
  if (parsed === undefined) return false;
  return !checkDns || resolvesOnlyPublicAddresses(parsed.hostname);
}

async function fetchPublicIcon(url: string, deps?: TeamsApiDeps): Promise<BotPictureResult> {
  const fetchImpl = deps?.fetchImpl ?? fetch;
  const checkDns = deps?.fetchImpl === undefined;
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_PUBLIC_REDIRECTS; hop += 1) {
      if (!(await canFetchPublicTarget(current, checkDns))) {
        return { picture: undefined, transientFailure: false };
      }
      const response = await fetchImpl(current, {
        headers: { "Accept-Encoding": "identity" },
        redirect: "manual",
        signal: AbortSignal.timeout(ICON_FETCH_TIMEOUT_MS),
      });
      if (response.status >= 300 && response.status < 400) {
        const next = readRedirectTarget(response, current);
        await response.body?.cancel();
        if (next === undefined || hop === MAX_PUBLIC_REDIRECTS) {
          return { picture: undefined, transientFailure: false };
        }
        current = next;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        const isTransient = response.status === 429 || response.status >= 500;
        return { picture: undefined, transientFailure: isTransient };
      }
      return { picture: await readPictureResponse(response), transientFailure: false };
    }
    return { picture: undefined, transientFailure: false };
  } catch {
    return { picture: undefined, transientFailure: true };
  }
}

async function downloadBotIcon(
  session: TeamsAuthSession,
  iconUrl: string,
  deps?: TeamsApiDeps,
): Promise<BotPictureResult> {
  if (isKeptByTeams(iconUrl)) {
    const request = { operation: "picture", url: iconUrl, signIn: "file" } as const;
    return {
      picture: await readPictureResponse(await requestTeams(session, request, deps)),
      transientFailure: false,
    };
  }
  if (isTrustedTeamsUrl(iconUrl)) {
    const request = { operation: "picture", url: iconUrl, signIn: "picture" } as const;
    return {
      picture: await readPictureResponse(await requestTeams(session, request, deps)),
      transientFailure: false,
    };
  }
  return fetchPublicIcon(iconUrl, deps);
}

/** Reads a Teams bot or app icon from its short profile (`28:` MRI), if Teams provides one. */
export async function fetchTeamsBotPicture(
  session: TeamsAuthSession,
  mri: string,
  deps?: TeamsApiDeps,
): Promise<BotPictureResult> {
  try {
    const iconUrl = await resolveBotIconUrl(session, mri, deps);
    if (iconUrl === undefined) return { picture: undefined, transientFailure: false };
    return await downloadBotIcon(session, iconUrl, deps);
  } catch (err) {
    const problem = classifyChatProblem(err);
    if (isNotFound(err) || problem === "refused") {
      return { picture: undefined, transientFailure: false };
    }
    if (problem === "signed_out" || problem === "rate_limited") throw err;
    return { picture: undefined, transientFailure: true };
  }
}
