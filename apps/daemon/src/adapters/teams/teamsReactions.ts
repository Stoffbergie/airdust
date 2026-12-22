const EMOJI_BY_KEY: Readonly<Record<string, string>> = {
  like: "👍",
  heart: "❤️",
  laugh: "😂",
  surprised: "😮",
  sad: "😢",
  angry: "😠",
};

const CODE_POINT_KEY = /^((?:[0-9a-f]{4,5}-)*[0-9a-f]{4,5})_/i;

/** Shows a Teams reaction key such as `like` or `1f680_rocket` as its emoji. */
export function teamsReactionKeyToEmoji(key: string): string {
  const named = EMOJI_BY_KEY[key.toLowerCase()];
  if (named !== undefined) return named;
  const codePoints = CODE_POINT_KEY.exec(key)?.[1];
  if (codePoints === undefined) return key;
  return String.fromCodePoint(...codePoints.split("-").map((hex) => Number.parseInt(hex, 16)));
}

/** Finds the Teams reaction key of an emoji. */
export function teamsEmojiToReactionKey(emoji: string): string | undefined {
  return Object.entries(EMOJI_BY_KEY).find(([, known]) => known === emoji)?.[0];
}
