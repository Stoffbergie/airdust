const LIGHTEST_SKIN_TONE = 0x1f3fb;
/** Every hand or person in an emoji. The hands two people hold between them take no tone. */
const HANDS_AND_PEOPLE = /(?!🤝\u200D)(\p{Emoji_Modifier_Base})\uFE0F?/gu;

/** Gives the hands and people in an emoji one of the five skin tones, from 1, the lightest, to 5. */
export function withSkinTone(emoji: string, tone: number): string {
  const modifier = String.fromCodePoint(LIGHTEST_SKIN_TONE + tone - 1);
  return emoji.replaceAll(HANDS_AND_PEOPLE, `$1${modifier}`);
}

/**
 * Takes the skin tone off an emoji, and the invisible mark that asks for its colour picture. A skin
 * tone on its own is an emoji too, and stays.
 */
export function splitSkinTone(emoji: string): { readonly base: string; readonly tone?: number } {
  const [modifier] = /\p{Emoji_Modifier}/u.exec(emoji) ?? [];
  const base = emoji.replaceAll(/\p{Emoji_Modifier}|\uFE0F/gu, "");
  if (base === "") return { base: emoji };
  const codePoint = modifier?.codePointAt(0);
  return codePoint === undefined ? { base } : { base, tone: codePoint - LIGHTEST_SKIN_TONE + 1 };
}
