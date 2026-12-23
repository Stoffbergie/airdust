const LIGHTEST_SKIN_TONE = 0x1f3fb;
/** Every hand or person in an emoji. The hands two people hold between them take no tone. */
const HANDS_AND_PEOPLE = /(?!🤝\u200D)(\p{Emoji_Modifier_Base})\uFE0F?/gu;

/** Gives the hands and people in an emoji one of the five skin tones, from 1, the lightest, to 5. */
export function withSkinTone(emoji: string, tone: number): string {
  const modifier = String.fromCodePoint(LIGHTEST_SKIN_TONE + tone - 1);
  return emoji.replaceAll(HANDS_AND_PEOPLE, `$1${modifier}`);
}
