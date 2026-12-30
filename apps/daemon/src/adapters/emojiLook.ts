const ONE_EMOJI = /^\p{RGI_Emoji}$/v;
/** The sign that asks for the coloured look of an emoji. */
const EMOJI_LOOK = "\uFE0F";
/** A sign that is only shown in colour when that is asked for, where nothing asks for it yet. */
const WITHOUT_LOOK = /(?!\p{Emoji_Presentation})\p{Emoji}(?![\uFE0F\p{Emoji_Modifier}])/gu;

/** Writes an emoji without asking for its look, to compare it with one that does. */
export function toPlainEmoji(emoji: string): string {
  return emoji.replaceAll(EMOJI_LOOK, "");
}

/** Writes one emoji the way it is shown, as ❤ and ❤‍🔥 also come without asking for their look. */
export function toShownEmoji(sign: string): string | undefined {
  return [sign, sign.replaceAll(WITHOUT_LOOK, `$&${EMOJI_LOOK}`)].find((form) =>
    ONE_EMOJI.test(form),
  );
}
