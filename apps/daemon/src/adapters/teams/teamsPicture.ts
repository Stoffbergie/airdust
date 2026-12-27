import type { PersonPicture } from "../../store/personPictures.ts";
import { classifyChatProblem, isNotFound } from "../chatProblem.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { fetchTeamsBotPicture, TemporaryPictureError } from "./teamsBotPicture.ts";

const PERSON_MRI = /^8:/;
const BOT_MRI = /^28:/;
/** Belongs to nobody, so Teams answers with the silhouette it sends for anyone without a picture. */
const NOBODY_MRI = "8:orgid:00000000-0000-0000-0000-000000000000";

/** The silhouette each account gets, or nothing for an account that gets none. */
const silhouettes = new Map<string, PersonPicture | undefined>();

/**
 * Asks for one picture. Someone Teams does not know has none. Leaves out the name, because Teams
 * draws initials for a named person without a picture.
 */
async function requestPicture(
  session: TeamsAuthSession,
  mri: string,
  deps?: TeamsApiDeps,
  ignoreRefused = false,
): Promise<PersonPicture | undefined> {
  const path = `users/${encodeURIComponent(session.oid)}/profilepicturev2/${encodeURIComponent(mri)}`;
  const url = `${session.middleTier}/beta/${path}?size=HR96x96`;
  try {
    const request = { operation: "picture", url, signIn: "picture" } as const;
    return await readPictureResponse(await requestTeams(session, request, deps));
  } catch (err) {
    if (isNotFound(err) || (ignoreRefused && classifyChatProblem(err) === "refused")) {
      return undefined;
    }
    throw err;
  }
}

/** Reads the silhouette once. Without it, because Teams refused, every picture counts as real. */
async function readSilhouette(
  session: TeamsAuthSession,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  const account = `${session.tenantId}:${session.oid}`;
  if (silhouettes.has(account)) return silhouettes.get(account);
  try {
    const silhouette = await requestPicture(session, NOBODY_MRI, deps);
    silhouettes.set(account, silhouette);
    return silhouette;
  } catch (err) {
    if (classifyChatProblem(err) === "refused") return undefined;
    throw err;
  }
}

/** Reads the small picture someone or a bot has in Teams. */
export async function fetchTeamsPicture(
  session: TeamsAuthSession,
  person: string,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  const mri = person.slice(person.lastIndexOf("/") + 1);
  const isBot = BOT_MRI.test(mri);
  let transientFailure: "none" | "cdn" | "teams" = "none";
  if (isBot) {
    const botResult = await fetchTeamsBotPicture(session, mri, deps);
    if (botResult.picture !== undefined) return botResult.picture;
    transientFailure = botResult.transientFailure;
  } else if (!PERSON_MRI.test(mri)) {
    return undefined;
  }
  const [silhouette, picture] = await Promise.all([
    readSilhouette(session, deps),
    requestPicture(session, mri, deps, isBot),
  ]);
  const isSilhouette =
    silhouette !== undefined &&
    picture !== undefined &&
    Buffer.compare(silhouette.bytes, picture.bytes) === 0;
  const resolved = isSilhouette ? undefined : picture;
  if (resolved === undefined && transientFailure === "cdn") throw new TemporaryPictureError({});
  if (resolved === undefined && transientFailure === "teams") {
    throw new Error("Teams bot profile lookup failed temporarily.");
  }
  return resolved;
}
