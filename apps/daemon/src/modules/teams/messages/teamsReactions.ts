import { splitSkinTone, withSkinTone } from "../../emoji/skinTone.ts";
import { TEAMS_CODE_POINT_KEYS } from "./teamsCodePointKeys.ts";
import { TEAMS_EMOJI_BY_NAME } from "./teamsEmojiNames.ts";

const EMOJI_BY_KEY = new Map([
  ["like", "👍"],
  ["heart", "❤️"],
  ["laugh", "😆"],
  ["surprised", "😮"],
  ["sad", "😢"],
  ["angry", "😠"],
  ["starmser", "⭐"],
  ["likewithfacemser", "👍"],
  ["1f4c6_tearoffcalendar", "🗓️"],
]);

/** Names found in messages that Microsoft does not list. */
const UNLISTED_NAMES =
  "starmser likewithfacemser pedestrian person_kneeling personinmotorizedwheelchair personinmanualwheelchair";
/** Names of a drawing with a story of its own, such as a sad dog, that only looks like its emoji. */
const THEMED_NAMES =
  "saddog sadmonkey sadkoala shake mmm lamb reindeer avocadolove snegovik 50th_mail";
const NAMES_NOT_SENT = new Set(`${UNLISTED_NAMES} ${THEMED_NAMES}`.split(" "));

const CODE_POINT_KEY = /^([0-9][0-9a-f]{3,4}(?:(?:-|_200d_)[0-9a-f]{4,5})*)_/i;
/** A lone sign such as ☀, which is only drawn in colour when that is asked for. */
const DRAWN_AS_TEXT = /^\P{Emoji_Presentation}$/u;
const COLOUR_PICTURE = "\uFE0F";
const SKIN_TONE_KEY = /^(.+)-tone([1-5])$/;

function findEmoji(name: string): string | undefined {
  const known = EMOJI_BY_KEY.get(name.toLowerCase()) ?? TEAMS_EMOJI_BY_NAME.get(name);
  if (known !== undefined) return known;
  const codePoints = CODE_POINT_KEY.exec(name)?.[1];
  if (codePoints === undefined) return undefined;
  const parts = codePoints.split(/[-_]/).map((hex) => Number.parseInt(hex, 16));
  return String.fromCodePoint(...parts).replace(DRAWN_AS_TEXT, `$&${COLOUR_PICTURE}`);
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

/** The plain ones among names of which others show the same emoji on a dog, a robot or a hero. */
const PLAIN_NAMES =
  "smiledog koala boxingglove clappinghands selfiehand crossedfingers handsinair soccerball wing trex recycle reminderribbon headphone".split(
    " ",
  );

const NAMED_KEYS = [
  ...[...TEAMS_EMOJI_BY_NAME.keys()].toReversed(),
  ...PLAIN_NAMES,
  ...TEAMS_CODE_POINT_KEYS,
];

function toKeysByEmoji(keys: ReadonlyArray<string>): ReadonlyMap<string, string> {
  return new Map(
    keys
      .filter((key) => !NAMES_NOT_SENT.has(key))
      .map((key) => [splitSkinTone(teamsReactionKeyToEmoji(key)).base, key]),
  );
}

const KEYS_WITH_TONES = toKeysByEmoji(NAMED_KEYS);
const KEYS = toKeysByEmoji([...NAMED_KEYS, ...[...EMOJI_BY_KEY.keys()].toReversed()]);

/** Lists every emoji Teams takes as a reaction, without the mark that asks for its colour picture. */
export function listTeamsReactionEmoji(): ReadonlyArray<string> {
  return [...KEYS.keys()];
}

/** Finds the Teams reaction key of an emoji. */
export function teamsEmojiToReactionKey(emoji: string): string | undefined {
  const { base, tone } = splitSkinTone(emoji);
  if (tone === undefined) return KEYS.get(base);
  const key = KEYS_WITH_TONES.get(base);
  return key === undefined ? undefined : `${key}-tone${String(tone)}`;
}

/** Emoji that a message has another drawing for than a reaction, or that cannot be a reaction. */
const DRAWINGS = new Map([
  ...KEYS,
  ["👍", "yes"],
  ["😢", "cry"],
  ["🙁", "sad"],
  ["🚶", "pedestrian"],
  ["🧎", "person_kneeling"],
  ["🧑‍🦼", "personinmotorizedwheelchair"],
  ["🧑‍🦽", "personinmanualwheelchair"],
  ["🥴", "1f974_woozyface"],
  ["😣", "1f623_perseveringface"],
  ["🧷", "1f9f7_safetypin"],
  ["🏩", "1f3e9_lovehotel"],
  ["☺", "263a_smilingface"],
]);

/** Finds the drawing Teams has of an emoji, and its skin tone, to write it in a message. */
export function findTeamsDrawing(
  emoji: string,
): { readonly name: string; readonly tone?: number | undefined } | undefined {
  const { base, tone } = splitSkinTone(emoji);
  const name = DRAWINGS.get(base);
  return name === undefined ? undefined : { name, tone };
}
