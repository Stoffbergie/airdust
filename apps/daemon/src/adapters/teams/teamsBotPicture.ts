// @effect-diagnostics globalFetch:off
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
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const ICON_URL_KEYS = ["imageUri", "smallImageUrl", "largeImageUrl", "iconUrl"] as const;

function isPrivateHost(host: string): boolean {
  const clean = host.replace(/\.+$/, "");
  if (
    clean.length === 0 ||
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal") ||
    clean.includes(":") ||
    /^\d+$/.test(clean)
  ) {
    return true;
  }
  return IPV4_LITERAL_RE.test(clean) && PRIVATE_IPV4_RE.test(clean);
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  const parsed = URL.parse(rawUrl);
  if (parsed === null || parsed.protocol !== "https:") return false;
  if (parsed.username.length > 0 || parsed.password.length > 0) return false;
  if (parsed.port.length > 0 && parsed.port !== "443") return false;
  return !isPrivateHost(parsed.hostname.toLowerCase());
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

async function fetchPublicIcon(
  url: string,
  fetchImpl: typeof fetch,
): Promise<PersonPicture | undefined> {
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_PUBLIC_REDIRECTS; hop += 1) {
      if (!isSafePublicHttpsUrl(current)) return undefined;
      const response = await fetchImpl(current, {
        headers: { "Accept-Encoding": "identity" },
        redirect: "manual",
        signal: AbortSignal.timeout(ICON_FETCH_TIMEOUT_MS),
      });
      if (response.status >= 300 && response.status < 400) {
        const next = readRedirectTarget(response, current);
        await response.body?.cancel();
        if (next === undefined || hop === MAX_PUBLIC_REDIRECTS) return undefined;
        current = next;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        return undefined;
      }
      return await readPictureResponse(response);
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function downloadBotIcon(
  session: TeamsAuthSession,
  iconUrl: string,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  if (isKeptByTeams(iconUrl)) {
    const request = { operation: "picture", url: iconUrl, signIn: "file" } as const;
    return readPictureResponse(await requestTeams(session, request, deps));
  }
  if (isTrustedTeamsUrl(iconUrl)) {
    const request = { operation: "picture", url: iconUrl, signIn: "picture" } as const;
    return readPictureResponse(await requestTeams(session, request, deps));
  }
  return fetchPublicIcon(iconUrl, deps?.fetchImpl ?? fetch);
}

/** Reads a Teams bot or app icon from its short profile (`28:` MRI), if Teams provides one. */
export async function fetchTeamsBotPicture(
  session: TeamsAuthSession,
  mri: string,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  try {
    const iconUrl = await resolveBotIconUrl(session, mri, deps);
    if (iconUrl === undefined) return undefined;
    return await downloadBotIcon(session, iconUrl, deps);
  } catch (err) {
    const problem = classifyChatProblem(err);
    if (isNotFound(err) || problem === "refused") return undefined;
    throw err;
  }
}
