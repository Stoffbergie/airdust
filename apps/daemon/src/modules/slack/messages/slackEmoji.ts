import type { OwnEmoji } from "../../emoji/store/storedOwnEmoji.ts";
import { readPictureResponse } from "../../files/pictureResponse.ts";
import type { PersonPicture } from "../../people/store/personPictures.ts";
import { requestSlackPicture } from "../people/slackPicture.ts";
import {
  asRecord,
  asString,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "../slackHttp.ts";

const ALIAS = "alias:";

const MAX_ALIAS_HOPS = 4;

function isEmojiPicture(url: string): boolean {
  const { protocol, host } = URL.parse(url) ?? {};
  return protocol === "https:" && host === "emoji.slack-edge.com";
}

function resolveEmojiPictureUrl(targets: Record<string, unknown>, initial: string): string {
  let current = initial;
  for (let hop = 0; hop < MAX_ALIAS_HOPS && current.startsWith(ALIAS); hop += 1) {
    current = asString(targets[current.slice(ALIAS.length)]);
  }
  return current;
}

/** Lists the emoji a workspace made. Second names of standard emoji are left out. */
export async function fetchSlackOwnEmoji(
  session: SlackWorkspaceSession,
  deps?: SlackApiDeps,
): Promise<ReadonlyArray<OwnEmoji>> {
  const data = await slackPostForWorkspace({ method: "emoji.list", session, params: {}, deps });
  const targets = asRecord(data["emoji"]);
  return Object.entries(targets).flatMap(([name, value]) => {
    const pictureUrl = resolveEmojiPictureUrl(targets, asString(value));
    return isEmojiPicture(pictureUrl) ? [{ name, pictureUrl }] : [];
  });
}

/** Reads the picture of an emoji, or nothing when it cannot be had now. */
export async function fetchSlackEmojiPicture(
  url: string,
  signal?: AbortSignal,
): Promise<PersonPicture | undefined> {
  if (!isEmojiPicture(url)) return undefined;
  const response = await requestSlackPicture(url, undefined, signal);
  return response.ok ? readPictureResponse(response) : undefined;
}
