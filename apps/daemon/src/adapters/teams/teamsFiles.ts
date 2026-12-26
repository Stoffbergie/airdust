// @effect-diagnostics globalFetch:off
import type { ChatFileRequest } from "../chatDriver.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "./teamsApi.ts";
import { isKeptByTeams, isPublicPicture } from "./teamsMedia.ts";

/**
 * Asks Teams for a picture, video or voice message. A picture on a public site needs no session,
 * and that site refusing it says nothing about Teams itself.
 */
export async function fetchTeamsFile(
  openSession: () => Promise<TeamsAuthSession>,
  url: string,
  { range, signal }: ChatFileRequest,
  deps?: TeamsApiDeps,
): Promise<Response> {
  if (isKeptByTeams(url)) {
    const request = { operation: "file", url, signIn: "file", range, signal } as const;
    return requestTeams(await openSession(), request, deps);
  }
  if (!isPublicPicture(url)) throw new Error("Refused a file outside Teams.");
  const response = await (deps?.fetchImpl ?? fetch)(url, {
    headers: { "Accept-Encoding": "identity" },
    redirect: "error",
    signal,
  });
  if (response.ok) return response;
  await response.body?.cancel();
  throw new Error("The picture could not be read.");
}
