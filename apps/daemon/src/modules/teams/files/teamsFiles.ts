// @effect-diagnostics globalFetch:off
import type { ChatFileRequest } from "../../chat/sync/chatDriver.ts";
import { isSharePointFile } from "../../links/sharePointLinks.ts";
import type { SharePointOwner } from "../signIn/sharePointSignIn.ts";
import { requestTeams, type TeamsApiDeps, type TeamsAuthSession } from "../teamsApi.ts";
import { fetchSharePointFile } from "./sharePointFiles.ts";
import { isKeptByTeams, isPublicPicture } from "./teamsMedia.ts";

/**
 * Asks Teams for a picture, video or voice message, and SharePoint for a shared file. Only Teams
 * itself needs its session, and a public site refusing a picture says nothing about Teams.
 */
export async function fetchTeamsFile(
  account: SharePointOwner & { readonly openSession: () => Promise<TeamsAuthSession> },
  url: string,
  request: ChatFileRequest,
  deps?: TeamsApiDeps,
): Promise<Response> {
  const { range, signal } = request;
  if (isKeptByTeams(url)) {
    const question = { operation: "file", url, signIn: "file", range, signal } as const;
    return requestTeams(await account.openSession(), question, deps);
  }
  if (isSharePointFile(url)) return fetchSharePointFile(account, url, request, deps);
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
