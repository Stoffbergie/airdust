import type { WrittenText } from "@airdust/contracts";

import { findTeamsDrawing } from "./teamsReactions.ts";

const DRAWINGS =
  "https://statics.teams.cdn.office.net/evergreen-assets/personal-expressions/v2/assets/emoticons";
/**
 * An emoji by itself, or the two fists Teams draws as one. One that asks to be shown as text, and
 * one with a skin tone behind it that does not belong to it, stay as they are.
 */
const EMOJI = /🤜🤛|(?!\p{Emoji_Modifier})\p{RGI_Emoji}(?![\p{Emoji_Modifier}\uFE0E])/gv;
/** Teams shows up to this many emoji large when a message has nothing else. */
const MOST_LARGE = 3;
/** Teams refuses a message that gets too long, and every drawing adds a few hundred characters. */
const MOST_CHARACTERS = 24_000;
const CHARACTERS_PER_DRAWING = 400;

type EmojiSize = 20 | 50;

/** How large Teams draws the emoji of a message. Nothing when they stay the signs they are. */
export function chooseEmojiSize(
  written: WrittenText,
  { hasPictures }: { readonly hasPictures: boolean },
): EmojiSize | undefined {
  const text = written.map(({ spans }) => spans.map((span) => span.text).join("")).join("\n");
  const count = [...text.matchAll(EMOJI)].length;
  if (text.length + count * CHARACTERS_PER_DRAWING > MOST_CHARACTERS) return undefined;
  const isPlain = !hasPictures && written.every(({ kind }) => kind === "text");
  const isOnlyEmoji = isPlain && text.replaceAll(EMOJI, "").trim() === "";
  return isOnlyEmoji && count <= MOST_LARGE ? 50 : 20;
}

function drawEmoji(sign: string, size: EmojiSize): string {
  const drawing = findTeamsDrawing(sign);
  if (drawing === undefined) return sign;
  const { name, tone } = drawing;
  const key = tone === undefined ? name : `${name}-tone${String(tone)}`;
  const look = tone === undefined ? "f" : `f_s${String(tone + 1)}`;
  const px = String(size);
  const picture = `<img itemscope itemtype="http://schema.skype.com/Emoji" itemid="${key}" src="${DRAWINGS}/${name}/default/${px}_${look}.png" title="${sign}" alt="${sign}" style="width:${px}px;height:${px}px;">`;
  return `<span contenteditable="false" title="${sign}" type="(${key})" class="animated-emoticon-${px}-${key}" itemscope>${picture}</span>`;
}

/** Has Teams show its own drawing of each emoji in some HTML text, where it has one. */
export function drawTeamsEmoji(html: string, size: EmojiSize): string {
  return html.replaceAll(EMOJI, (sign) => drawEmoji(sign, size));
}
