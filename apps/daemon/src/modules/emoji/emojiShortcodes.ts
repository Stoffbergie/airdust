import { findCountryFlag, nameCountryFlag } from "@airdust/shared/emoji/countryFlag";
import { SLACK_EMOJI_NAMES } from "@airdust/shared/emoji/emojiNames";

import { splitSkinTone, withSkinTone } from "./skinTone.ts";

const EMOJI_BY_SHORTCODE: ReadonlyMap<string, string> = new Map(
  [...SLACK_EMOJI_NAMES.matchAll(/(\S+) (\S+)/g)].map(([, name = "", emoji = ""]) => [name, emoji]),
);

function findEmoji(shortcode: string): string | undefined {
  return findCountryFlag(shortcode) ?? EMOJI_BY_SHORTCODE.get(shortcode);
}

/**
 * Shows a shortcode as its emoji, or as `:name:` for custom and unknown ones. Its skin tones count
 * from 2, the lightest, to 6.
 */
export function shortcodeToEmoji(shortcode: string): string {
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
export function replaceShortcodes(text: string): string {
  return text.replaceAll(STORED_SHORTCODE, (_, name?: string, atEnd = "") =>
    shortcodeToEmoji(name ?? atEnd),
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

/** Finds the shortcode of an emoji. */
export function emojiToShortcode(emoji: string): string | undefined {
  const [, ownName] = /^:([^:\s]+):$/.exec(emoji) ?? [];
  if (ownName !== undefined) return ownName;
  const { base, tone } = splitSkinTone(emoji);
  const shortcode = findShortcode(base);
  if (shortcode === undefined || tone === undefined) return shortcode;
  return `${shortcode}::skin-tone-${String(tone + 1)}`;
}
