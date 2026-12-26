// @effect-diagnostics globalFetch:off
import type { PersonPicture } from "../../store/personPictures.ts";
import { parseRetryAfterMs } from "../httpRetryAfter.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import {
  requestSlackUser,
  type SlackApiDeps,
  SlackApiError,
  type SlackWorkspaceSession,
  takeSlackPictureUrl,
} from "./slackHttp.ts";

const REQUEST_TIMEOUT_MS = 15_000;

/** Tells an uploaded picture from Slack's standard ones and from those kept by other companies. */
function isUploadedPicture(url: string): boolean {
  const { protocol, host } = URL.parse(url) ?? {};
  return protocol === "https:" && host === "avatars.slack-edge.com";
}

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

/** Reads the small picture someone uploaded to Slack. */
export async function fetchSlackPicture(
  session: SlackWorkspaceSession,
  userId: string,
  deps?: SlackApiDeps,
  workspaceTeamId?: string,
): Promise<PersonPicture | undefined> {
  const slackUserId = userId.toUpperCase();
  if (slackUserId.length === 0) return undefined;
  const knownUrl = takeSlackPictureUrl(session.teamId, slackUserId);
  const url =
    knownUrl ?? (await requestSlackUser(session, slackUserId, deps, workspaceTeamId)).pictureUrl;
  if (!isUploadedPicture(url)) return undefined;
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
