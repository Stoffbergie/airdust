// @effect-diagnostics globalDate:off
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** What a clock on the wall says: the day, and the minutes since its midnight. */
export interface WallTime {
  readonly dateKey: string;
  readonly minute: number;
}

/** The time zones people name behind a time. `ET` and `PT` only count in capitals. */
const NAMED_ZONES: ReadonlyArray<readonly [pattern: RegExp, timeZone: string]> = [
  [/^(?:SAST\b|(?:SA|south african?) time\b)/i, "Africa/Johannesburg"],
  [/^(?:UTC|GMT)\b(?! ?\d)/i, "UTC"],
  [/^(?:CES?T\b|(?:dutch|amsterdam) time\b)/i, "Europe/Amsterdam"],
  [/^(?:BST|(?:UK|London) time)\b/i, "Europe/London"],
  [/^(?:ET\b|[Ee][SsDd][Tt]\b|[Nn]ew [Yy]ork time\b)/, "America/New_York"],
  [/^(?:PT\b|[Pp][SsDd][Tt]\b)/, "America/Los_Angeles"],
];
/** Makes another clock of a zone, as in `UTC+3` or `CET -1`. */
const OFFSET_BEHIND = /^ ?[+−-] ?\d/;
/** Words for a clock that cannot be known, such as `IST`, `GMT+3`, `Europe/Berlin` or `my time`. */
const UNKNOWN_ZONE =
  /^(?:(?:UTC|GMT|utc|gmt|ist|msk|jst|kst|cst|cdt|mdt|aest|aedt|awst|nzst|nzdt|sgt|hkt|eet|eest|IST|MSK|JST|KST|CST|CDT|MST|MDT|CT|MT|AEST|AEDT|AWST|NZST|NZDT|SGT|HKT|EAT|WAT|EET|EEST)\b|(?:Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)\/[A-Z]\w+|(?:my|our|their|his|her|local) [Tt]ime\b)/;
/**
 * Words that only stand for a clock right behind a time, such as `PKT`, `Pacific` or `Montreal
 * time`.
 */
const OTHER_ZONE =
  /^(?!(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs)?|Fri|Sat(?:ur)?|Sun)(?:day)?\b|(?:Today|Tomorrow|Tonight)\b)(?:(?!SAT\b)[A-Z]{2,4}T\b|(?:[Pp]acific|[Ee]astern|[Cc]entral|[Mm]ountain)\b(?! [A-Z])|(?:[A-Z]\w+(?: \w+)?|[A-Z]\w+(?: [A-Z]\w+)*) [Tt]ime\b)/;

/** Reads the clock of a time zone, or of this Mac without one. */
export function readWallTime(ms: number, timeZone?: string): WallTime {
  const date = new Date(ms);
  const shown =
    timeZone === undefined
      ? new Date(ms - date.getTimezoneOffset() * MINUTE_MS).toISOString()
      : date.toLocaleString("sv-SE", { timeZone });
  const minute = Number(shown.slice(11, 13)) * 60 + Number(shown.slice(14, 16));
  return { dateKey: shown.slice(0, 10), minute };
}

/** When a clock shows this. Nothing for an hour it skips. A minute past midnight is the next day. */
export function findMoment({ dateKey, minute }: WallTime, timeZone?: string): number | undefined {
  const wanted = Date.parse(dateKey) + minute * MINUTE_MS;
  const readOffset = (ms: number) => {
    const shown = readWallTime(ms, timeZone);
    return Date.parse(shown.dateKey) + shown.minute * MINUTE_MS - ms;
  };
  const moment = wanted - readOffset(wanted - readOffset(wanted));
  return moment + readOffset(moment) === wanted ? moment : undefined;
}

/** The first day a clock shows this minute after a moment, when that is today or within 12 hours. */
export function findNextDay(ms: number, minute: number, timeZone?: string): string | undefined {
  const { dateKey, minute: minuteNow } = readWallTime(ms, timeZone);
  if (minute > minuteNow) return dateKey;
  const nextDay = new Date(Date.parse(dateKey) + DAY_MS).toISOString().slice(0, 10);
  const next = findMoment({ dateKey: nextDay, minute }, timeZone);
  return next !== undefined && next - ms <= DAY_MS / 2 ? nextDay : undefined;
}

/** Reads the time zone that some words start with. */
export function readNamedZone(
  words: string,
): { readonly timeZone: string | undefined; readonly length: number } | undefined {
  for (const [pattern, timeZone] of NAMED_ZONES) {
    const match = pattern.exec(words);
    if (match === null) continue;
    const { length } = match[0];
    return { timeZone: OFFSET_BEHIND.test(words.slice(length)) ? undefined : timeZone, length };
  }
  const other = UNKNOWN_ZONE.exec(words) ?? OTHER_ZONE.exec(words);
  return other === null ? undefined : { timeZone: undefined, length: other[0].length };
}

/** Whether a time zone is named anywhere in a text, by its own name or in words like `my time`. */
export function namesZone(text: string): boolean {
  return Array.from(text.matchAll(/\b[a-z]/gi)).some(({ index }) => {
    const words = text.slice(index);
    return UNKNOWN_ZONE.test(words) || NAMED_ZONES.some(([pattern]) => pattern.test(words));
  });
}
