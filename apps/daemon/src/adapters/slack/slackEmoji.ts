import { findCountryFlag, nameCountryFlag } from "@airdust/shared/countryFlag";
import { SLACK_EMOJI_NAMES } from "@airdust/shared/emojiNames";

import type { OwnEmoji } from "../../store/ownEmoji.ts";
import type { PersonPicture } from "../../store/personPictures.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import { splitSkinTone, withSkinTone } from "../skinTone.ts";
import {
  asRecord,
  asString,
  type SlackApiDeps,
  slackPostForWorkspace,
  type SlackWorkspaceSession,
} from "./slackHttp.ts";
import { requestSlackPicture } from "./slackPicture.ts";

const EMOJI_BY_SHORTCODE: ReadonlyMap<string, string> = new Map(
  [...SLACK_EMOJI_NAMES.matchAll(/(\S+) (\S+)/g)].map(([, name = "", emoji = ""]) => [name, emoji]),
);

function findEmoji(shortcode: string): string | undefined {
  return findCountryFlag(shortcode) ?? EMOJI_BY_SHORTCODE.get(shortcode);
}

/**
 * Shows a Slack shortcode as its emoji, or as `:name:` for custom and unknown ones. Slack numbers
 * skin tones from 2, the lightest, to 6.
 */
export function slackShortcodeToEmoji(shortcode: string): string {
  const [, base = shortcode, tone] = WITH_SKIN_TONE.exec(shortcode) ?? [];
  const emoji = findEmoji(base);
  if (emoji === undefined) return `:${base}:`;
  return tone === undefined ? emoji : withSkinTone(emoji, Number(tone) - 1);
}

const WITH_SKIN_TONE = /^(.+)::skin-tone-([2-6])$/;

const STORED_SHORTCODE =
  /(?<![\p{L}\p{N}_]):([a-z0-9_+'-]+):(?!\d)|(?<!\d):([a-z0-9_+'-]+):(?![\p{L}\p{N}_])/gu;

/**
 * Shows the emoji in a text where they are still written as `:name:`. Between two letters, as in
 * `a:name:b`, it was typed that way.
 */
export function replaceSlackShortcodes(text: string): string {
  return text.replaceAll(STORED_SHORTCODE, (_, name?: string, atEnd = "") =>
    slackShortcodeToEmoji(name ?? atEnd),
  );
}

/** The usual name of each emoji, which comes first in the list of names. */
const SHORTCODES: ReadonlyMap<string, string> = new Map(
  [...EMOJI_BY_SHORTCODE]
    .toReversed()
    .map(([shortcode, emoji]) => [splitSkinTone(emoji).base, shortcode]),
);

function findShortcode(emoji: string): string | undefined {
  return SHORTCODES.get(emoji) ?? nameCountryFlag(emoji);
}

/** Finds the Slack shortcode of an emoji. */
export function slackEmojiToShortcode(emoji: string): string | undefined {
  const [, ownName] = /^:([^:\s]+):$/.exec(emoji) ?? [];
  if (ownName !== undefined) return ownName;
  const { base, tone } = splitSkinTone(emoji);
  const shortcode = findShortcode(base);
  if (shortcode === undefined || tone === undefined) return shortcode;
  return `${shortcode}::skin-tone-${String(tone + 1)}`;
}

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
