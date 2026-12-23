const LIGHTEST_SKIN_TONE = 0x1f3fb;

/** Gives a hand or person one of the five skin tones, from 1, the lightest, to 5. */
export function withSkinTone(emoji: string, tone: number): string {
  const [hand = "", ...rest] = emoji;
  const modifier = String.fromCodePoint(LIGHTEST_SKIN_TONE + tone - 1);
  return `${hand}${modifier}${rest.join("").replace(/^\uFE0F/, "")}`;
}
