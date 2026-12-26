import { withSkinTone } from "../skinTone.ts";
import { TEAMS_EMOJI_BY_NAME } from "./teamsEmojiNames.ts";

const EMOJI_BY_KEY = new Map([
  ["like", "👍"],
  ["heart", "❤️"],
  ["laugh", "😂"],
  ["surprised", "😮"],
  ["sad", "😢"],
  ["angry", "😠"],
  ["starmser", "⭐"],
  ["likewithfacemser", "👍"],
]);

const CODE_POINT_KEY = /^([0-9][0-9a-f]{3,4}(?:(?:-|_200d_)[0-9a-f]{4,5})*)_/i;
const SKIN_TONE_KEY = /^(.+)-tone([1-5])$/;

function findEmoji(name: string): string | undefined {
  const known = EMOJI_BY_KEY.get(name.toLowerCase()) ?? TEAMS_EMOJI_BY_NAME.get(name);
  if (known !== undefined) return known;
  const codePoints = CODE_POINT_KEY.exec(name)?.[1];
  if (codePoints === undefined) return undefined;
  return String.fromCodePoint(...codePoints.split(/[-_]/).map((hex) => Number.parseInt(hex, 16)));
}

/**
 * Shows a Teams reaction key such as `like`, `yes-tone4` or `1f680_rocket` as its emoji, and one a
 * company made itself, such as `party_blob;0-weu-d10-3b68`, as `:party_blob:`.
 */
export function teamsReactionKeyToEmoji(key: string): string {
  const [name = key, companyEmojiId] = key.split(";");
  if (companyEmojiId !== undefined) return `:${name}:`;
  const [, base = name, tone] = SKIN_TONE_KEY.exec(name) ?? [];
  const emoji = findEmoji(base);
  if (emoji === undefined) return `:${name}:`;
  return tone === undefined ? emoji : withSkinTone(emoji, Number(tone));
}

/** Finds the Teams reaction key of an emoji. */
export function teamsEmojiToReactionKey(emoji: string): string | undefined {
  return [...EMOJI_BY_KEY].find(([, known]) => known === emoji)?.[0];
}
