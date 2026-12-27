import type { OwnEmoji } from "../../store/ownEmoji.ts";
import type { PersonPicture } from "../../store/personPictures.ts";
import { readPictureResponse } from "../pictureResponse.ts";
import { withSkinTone } from "../skinTone.ts";
import { SLACK_EMOJI_NAMES } from "./slackEmojiNames.ts";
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

const FLAG_SHORTCODE = /^flag-([a-z])([a-z])$/;
const FLAG_LETTER_OFFSET = 0x1f1e6 - 0x61;

function findEmoji(shortcode: string): string | undefined {
  const letters = FLAG_SHORTCODE.exec(shortcode)?.slice(1);
  if (letters === undefined) return EMOJI_BY_SHORTCODE.get(shortcode);
  return String.fromCodePoint(
    ...letters.map((letter) => letter.charCodeAt(0) + FLAG_LETTER_OFFSET),
  );
}

/**
 * Shows a Slack shortcode as its emoji, or as `:name:` for custom and unknown ones. Slack numbers
 * skin tones from 2, the lightest, to 6.
 */
export function slackShortcodeToEmoji(shortcode: string): string {
  const [base = shortcode, tone] = shortcode.split("::skin-tone-");
  const emoji = findEmoji(base);
  if (emoji === undefined) return `:${base}:`;
  return tone === undefined ? emoji : withSkinTone(emoji, Number(tone) - 1);
}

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

/** Finds the Slack shortcode of an emoji. */
export function slackEmojiToShortcode(emoji: string): string | undefined {
  return [...EMOJI_BY_SHORTCODE].find(([, known]) => known === emoji)?.[0];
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
