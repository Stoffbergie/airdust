import type { WrittenText } from "@airdust/contracts";

import { findTeamsDrawing } from "./teamsReactions.ts";

const DRAWINGS =
  "https://statics.teams.cdn.office.net/evergreen-assets/personal-expressions/v2/assets/emoticons";
const EMOJI = /\p{RGI_Emoji}/gv;
/** Teams shows up to this many emoji large when a message has nothing else. */
const MOST_LARGE = 3;
/** Each one adds a few hundred characters, and Teams refuses a message that gets too long. */
const MOST_DRAWN = 50;

type EmojiSize = 20 | 50;

/** How large Teams draws the emoji of a message. Nothing when they stay the signs they are. */
export function chooseEmojiSize(written: WrittenText): EmojiSize | undefined {
  const text = written.map(({ spans }) => spans.map((span) => span.text).join("")).join("\n");
  const count = [...text.matchAll(EMOJI)].length;
  if (count > MOST_DRAWN) return undefined;
  const isOnlyEmoji = text.replaceAll(EMOJI, "").trim() === "";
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
