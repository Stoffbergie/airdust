// @effect-diagnostics globalFetch:off
import { isSlackAppId } from "../../chat/store/messages/chatAuthorId.ts";
import { parseRetryAfterMs } from "../../chat/sync/httpRetryAfter.ts";
import { readPictureResponse } from "../../files/pictureResponse.ts";
import type { PersonPicture } from "../../people/store/personPictures.ts";
import { isPublicSlackPicture, requestSlackAppPictureUrl } from "../messages/slackAppSender.ts";
import { SlackApiError } from "../slackApiError.ts";
import { requestSlackUser, type SlackApiDeps, type SlackWorkspaceSession } from "../slackHttp.ts";
import { takeSlackPictureUrl } from "./slackPictureUrls.ts";

const REQUEST_TIMEOUT_MS = 15_000;

/** Reads a picture whose address is public, so nobody signs in. */
export function requestSlackPicture(
  url: string,
  deps?: SlackApiDeps,
  signal?: AbortSignal,
): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return (deps?.fetchImpl ?? fetch)(url, {
    redirect: "error",
    signal: signal === undefined ? timeout : AbortSignal.any([timeout, signal]),
  });
}

async function requestPictureUrl(
  session: SlackWorkspaceSession,
  slackUserId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<string> {
  if (isSlackAppId(slackUserId)) {
    return requestSlackAppPictureUrl(session, slackUserId, deps, workspaceTeamId);
  }
  return (await requestSlackUser(session, slackUserId, deps, workspaceTeamId)).pictureUrl;
}

/** Reads the small picture someone uploaded to Slack, or that of an app. */
export async function fetchSlackPicture(
  session: SlackWorkspaceSession,
  userId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<PersonPicture | undefined> {
  const slackUserId = userId.toUpperCase();
  if (slackUserId.length === 0) return undefined;
  const knownUrl = takeSlackPictureUrl(session.teamId, slackUserId);
  const url = knownUrl ?? (await requestPictureUrl(session, slackUserId, deps, workspaceTeamId));
  if (!isPublicSlackPicture(url)) return undefined;
  const response = await requestSlackPicture(url, deps);
  if (response.status === 404) {
    return knownUrl === undefined
      ? undefined
      : fetchSlackPicture(session, slackUserId, deps, workspaceTeamId);
  }
  if (!response.ok) {
    const code = response.status === 429 ? "ratelimited" : `http_${String(response.status)}`;
    throw new SlackApiError({ method: "picture", code, retryAfterMs: parseRetryAfterMs(response) });
  }
  return readPictureResponse(response);
}
