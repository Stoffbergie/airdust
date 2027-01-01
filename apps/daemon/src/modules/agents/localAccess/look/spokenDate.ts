const MONTHS =
  "january february march april may june july august september october november december".split(
    " ",
  );
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WEEKDAY_NAME =
  "sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?";
const WEEKDAY = `(?:(?<weekday>${WEEKDAY_NAME})[.,]? )?`;
const MONTH = "(?<month>[a-z]{3,9})\\.?";
const DAY_OF_MONTH = "(?<day>\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(?:,? (?<year>\\d{4}))?";
const DAY_FIRST = new RegExp(`^${WEEKDAY}${DAY_OF_MONTH} (?:of )?${MONTH}${YEAR}$`);
const MONTH_FIRST = new RegExp(`^${WEEKDAY}${MONTH} ${DAY_OF_MONTH}${YEAR}$`);

/** How many words a time with dates can have, as in `Fri 1st of Jan 2027 .. Fri 8th of Jan 2027`. */
export const MAX_DATE_WORDS = 11;

interface SpokenDate {
  readonly year: string | undefined;
  readonly month: number;
  readonly day: number;
  /** Counted from Sunday, as `Date.getDay` does. */
  readonly weekday: number | undefined;
}

function findMonth(word: string): number {
  if (word === "sept") return 9;
  return MONTHS.findIndex((month) => month === word || month.slice(0, 3) === word) + 1;
}

/** Reads a date in words, such as `sat 9 jan` or `january 9th, 2027`. */
export function readSpokenDate(text: string): SpokenDate | undefined {
  const { groups } = DAY_FIRST.exec(text) ?? MONTH_FIRST.exec(text) ?? {};
  const month = findMonth(groups?.["month"] ?? "");
  if (groups === undefined || month === 0) return undefined;
  const weekday = WEEKDAYS.indexOf((groups["weekday"] ?? "").slice(0, 3));
  return {
    year: groups["year"],
    month,
    day: Number(groups["day"]),
    weekday: weekday === -1 ? undefined : weekday,
  };
}
