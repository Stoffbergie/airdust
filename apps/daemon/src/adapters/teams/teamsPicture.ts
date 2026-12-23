import type { PersonPicture } from "../../store/personPictures.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";

const PERSON_MRI = /^8:/;

/**
 * Reads someone's small picture from Teams. Leaves out their name, because Teams draws initials for
 * a named person without a picture.
 */
export async function fetchTeamsPicture(
  session: TeamsAuthSession,
  person: string,
  deps?: TeamsApiDeps,
): Promise<PersonPicture | undefined> {
  const mri = person.slice(person.lastIndexOf("/") + 1);
  if (!PERSON_MRI.test(mri)) return undefined;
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
