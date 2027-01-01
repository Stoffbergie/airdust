const FLAG_NAME = /^flag-([a-z])([a-z])$/;
const COUNTRY_FLAG = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
const FLAG_LETTER_OFFSET = 0x1f1e6 - 0x61;

/** The flag of a country by its Slack name, such as `flag-ca`. */
export function findCountryFlag(name: string): string | undefined {
  const letters = FLAG_NAME.exec(name)?.slice(1);
  return (
    letters &&
    String.fromCodePoint(...letters.map((letter) => letter.charCodeAt(0) + FLAG_LETTER_OFFSET))
  );
}

/** The Slack name of the flag of a country, such as `flag-ca`. */
export function nameCountryFlag(emoji: string): string | undefined {
  if (!COUNTRY_FLAG.test(emoji)) return undefined;
  const letters = Array.from(emoji, (sign) => (sign.codePointAt(0) ?? 0) - FLAG_LETTER_OFFSET);
  return `flag-${String.fromCodePoint(...letters)}`;
}
