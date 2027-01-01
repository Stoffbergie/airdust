import { toFirstName } from "../event/eventPeople.ts";
import type { EventPerson } from "../eventForm/eventForm.ts";
import { readTimeInText, type TextRange, type TimeInText } from "./timeInText.ts";

const EATING_RE = /\b(?:lunch|coffee|dinner|breakfast|drinks)\b/i;
const WITH_RE = /\b(?:with|met) +$/i;
const HAS_WITH_RE = /\b(?:with|met) /i;
const ALSO_RE = /(?:\band|[&,+]) +$/i;

/** What the title says besides the name of the event. */
export interface ReadTitle {
  readonly time: TimeInText;
  readonly people: ReadonlyArray<EventPerson>;
  /** Everything that was understood, which is marked while typing. */
  readonly ranges: ReadonlyArray<TextRange>;
}

function escapePattern(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function findName(text: string, name: string): ReadonlyArray<RegExpExecArray> {
  return [
    ...text.matchAll(new RegExp(`(?<![\\p{L}\\d-])${escapePattern(name)}(?![\\p{L}\\d-])`, "giu")),
  ];
}

function toFullName(person: EventPerson): string {
  const trimmed = person.name.trim();
  const parts = trimmed.split(/,\s*/);
  return parts.length === 2 && parts[1] !== "" ? `${parts[1]} ${parts[0]}` : trimmed;
}

/** Whether a first name stands where a person would, as in "with Sanne" or "with Sanne and Tom". */
function isPersonThere(text: string, match: RegExpExecArray): boolean {
  const before = text.slice(0, match.index);
  if (WITH_RE.test(before)) return true;
  return ALSO_RE.test(before) && HAS_WITH_RE.test(before);
}

function findWholeName(
  text: string,
  person: EventPerson,
  firstName: string,
): RegExpExecArray | undefined {
  const fullName = toFullName(person);
  if (fullName === firstName) return undefined;
  const [asFull] = findName(text, fullName);
  if (asFull !== undefined) return asFull;
  const raw = person.name.trim();
  return raw === fullName ? undefined : findName(text, raw)[0];
}

/**
 * Finds a person in the title. A first name can be any word, as in "Mark exams", so on its own it
 * only counts after a word like "with", and when nobody else has it.
 */
function findPerson(text: string, person: EventPerson, isOnlyOne: boolean): TextRange | undefined {
  const firstName = toFirstName(person);
  if (firstName.length < 2) return undefined;
  const whole = findWholeName(text, person, firstName);
  const first = isOnlyOne
    ? findName(text, firstName).find((match) => isPersonThere(text, match))
    : undefined;
  const match = whole ?? first;
  return match && { from: match.index, to: match.index + match[0].length };
}

function blankOut(title: string, ranges: ReadonlyArray<TextRange>): string {
  let text = title;
  for (const { from, to } of ranges) {
    text = text.slice(0, from) + " ".repeat(to - from) + text.slice(to);
  }
  return text;
}

const readFullName = (person: EventPerson) => toFullName(person).toLowerCase();
const readFirstName = (person: EventPerson) => toFirstName(person).toLowerCase();

function findUniqueFullNames(
  title: string,
  mentioned: ReadonlyArray<EventPerson>,
  byName: Map<string, Array<EventPerson>>,
): ReadonlyArray<{ readonly person: EventPerson; readonly range: TextRange }> {
  return mentioned.flatMap((person) => {
    if (byName.get(readFullName(person))?.length !== 1) return [];
    const match = findWholeName(title, person, toFirstName(person));
    return match === undefined
      ? []
      : [{ person, range: { from: match.index, to: match.index + match[0].length } }];
  });
}

/**
 * Reads when an event is and who is there from what was typed as its title. No word counts for
 * both. A name that belongs to more than one address says nothing.
 */
export function readTitle(
  title: string,
  options: { readonly todayKey: string; readonly people: ReadonlyArray<EventPerson> },
): ReadTitle {
  const lowerTitle = title.toLowerCase();
  const allMentioned = options.people.filter((person) =>
    lowerTitle.includes(readFirstName(person)),
  );
  const byFirstName = Map.groupBy(allMentioned, readFirstName);
  const byName = Map.groupBy(allMentioned, readFullName);
  const fullHits = findUniqueFullNames(title, allMentioned, byName);
  const fullRanges = fullHits.map(({ range }) => range);
  const time = readTimeInText(blankOut(title, fullRanges), options.todayKey);
  const text = blankOut(title, [...time.ranges, ...fullRanges]);
  const words = text.toLowerCase();
  const matchedFull = new Set(fullHits.map(({ person }) => person.email.toLowerCase()));
  const firstHits = allMentioned.flatMap((person) => {
    if (matchedFull.has(person.email.toLowerCase()) || !words.includes(readFirstName(person))) {
      return [];
    }
    if (byName.get(readFullName(person))?.length !== 1) return [];
    const isOnlyOne = byFirstName.get(readFirstName(person))?.length === 1;
    const range = findPerson(text, person, isOnlyOne);
    return range === undefined ? [] : [{ person, range }];
  });
  const found = [...fullHits, ...firstHits];
  return {
    time,
    people: found.map(({ person }) => person),
    ranges: [...time.ranges, ...found.map(({ range }) => range)],
  };
}

/** The name of the event, without the words that said when it is. */
export function cleanTitle(title: string, time: TimeInText): string {
  let text = title;
  for (const { from, to } of time.ranges.toSorted((a, b) => b.from - a.from)) {
    text = text.slice(0, from) + text.slice(to);
  }
  const trimmed = text.replaceAll(/\s+/g, " ").trim();
  return time.ranges.length === 0 ? trimmed : trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** Whether people meet over food or a drink, which needs no call. */
export function isEating(title: string): boolean {
  return EATING_RE.test(title);
}
