import type { PersonPicture } from "../../store/personPictures.ts";
import { isNotFound } from "../chatProblem.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";

const PERSON_MRI = /^8:/;
/** Belongs to nobody, so Teams answers with the silhouette it sends for anyone without a picture. */
const NOBODY_MRI = "8:orgid:00000000-0000-0000-0000-000000000000";

/** The silhouette each account gets, or nothing for an account that gets none. */
const silhouettes = new Map<string, PersonPicture | undefined>();

/** Leaves out the name, because Teams draws initials for a named person without a picture. */
async function requestPicture(
  session: TeamsAuthSession,
  mri: string,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  const path = `users/${encodeURIComponent(session.oid)}/profilepicturev2/${encodeURIComponent(mri)}`;
  const response = await requestTeams(
    session,
    {
      operation: "picture",
      url: `${session.middleTier}/beta/${path}?size=HR96x96`,
      signIn: "picture",
    },
    deps,
  );
  return readPictureResponse(response);
}

async function readSilhouette(
  session: TeamsAuthSession,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  const account = `${session.tenantId}:${session.oid}`;
  if (silhouettes.has(account)) return silhouettes.get(account);
  const silhouette = await requestPicture(session, NOBODY_MRI, deps).catch((err: unknown) => {
    if (isNotFound(err)) return undefined;
    throw err;
  });
  silhouettes.set(account, silhouette);
  return silhouette;
}

/** Reads the small picture someone has in Teams. */
export async function fetchTeamsPicture(
  session: TeamsAuthSession,
  person: string,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  const mri = person.slice(person.lastIndexOf("/") + 1);
  if (!PERSON_MRI.test(mri)) return undefined;
  const [silhouette, picture] = await Promise.all([
    readSilhouette(session, deps),
    requestPicture(session, mri, deps),
  ]);
  if (silhouette === undefined || picture === undefined) return picture;
  return Buffer.compare(silhouette.bytes, picture.bytes) === 0 ? undefined : picture;
}
