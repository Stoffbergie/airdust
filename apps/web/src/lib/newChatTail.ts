import type { NewChatPersonOption } from "@airdust/contracts";

import type { NewChatChoice, ParsedNewChatPrompt } from "./newChatInput.ts";
import { isNumberOfOne } from "./newChatPhones.ts";
import {
  foldSearch,
  isExactPersonSegment,
  matchesPersonNameOrEmail,
  splitInlineColon,
} from "./newChatSearch.ts";

const EXPLICIT_JOIN_RE = /^\s*(?:,?\s*(?:&|and(?![\p{L}\p{N}_-]))|with(?![\p{L}\p{N}_-]))\s*/iu;
const COMMA_WITH_RE = /^\s*,\s*with(?![\p{L}\p{N}_-])\s*/iu;
const EXPLICIT_COLON_SEP_RE = /(?<!\d):(?!\/\/)\s*|(?<=\d):(?!\/\/|\d)\s*/;
const COLON_SEP_RE = /(?<!\d):(?!\/\/|\d)\s*/;
const RECIPIENT_LIST_SEP_RE = /(?:\s*,\s*|\s+&\s+|\s+(?:and|with)\s+)/i;
const FILTER_SEGMENT_SEP_RE = /(?:\s*,\s*(?:(?:and|with)\s+)?|\s*&\s*|\s+(?:and|with)\s+)/i;
const FILTER_SEGMENT_SEP_GLOBAL_RE = /(?:\s*,\s*(?:(?:and|with)\s+)?|\s*&\s*|\s+(?:and|with)\s+)/gi;
const TRAILING_JOIN_RE = /(?:,\s*and|,|\s+&|\s+(?:and|with))$/i;
const TRAILING_FILTER_JOIN_RE = /(?:,\s*and|,|\s*&|\s+(?:and|with))$/i;
const STANDALONE_AMP_RE = /\s&(?:\s|$)/;
const NAME_WORD_RE = /^[\p{L}][\p{L}'’.-]*$/u;

function splitAtColon(
  text: string,
  pattern: RegExp = COLON_SEP_RE,
): {
  readonly before: string;
  readonly after: string | undefined;
} {
  const match = pattern.exec(text);
  if (match === null) return { before: text.trim(), after: undefined };
  return {
    before: text.slice(0, match.index).trim(),
    after: text.slice(match.index + match[0].length).trim(),
  };
}

function matchesUnpickedPerson(
  segment: string,
  choices: ReadonlyArray<NewChatChoice>,
  pickedKeys: ReadonlySet<string>,
): boolean {
  return choices.some(
    (choice) =>
      choice.kind === "person" &&
      !pickedKeys.has(choice.key) &&
      matchesPersonNameOrEmail(choice.person, segment),
  );
}

function splitRecipientSegments(
  text: string,
  choices: ReadonlyArray<NewChatChoice>,
): ReadonlyArray<string> | undefined {
  const trimmed = text.replace(TRAILING_JOIN_RE, "").trim();
  if (trimmed.length === 0) return undefined;
  const segments = trimmed.split(RECIPIENT_LIST_SEP_RE).map((raw, index) => {
    const clean = raw.trim();
    return index > 0 ? clean.replace(/^(?:and|with)\s+/i, "") : clean;
  });
  const allValidNames =
    segments.length > 0 &&
    segments.every((segment) => {
      if (isExactPersonSegment(segment, choices)) return true;
      const words = segment.split(/\s+/).filter(Boolean);
      return words.length >= 1 && words.length <= 2 && words.every((w) => NAME_WORD_RE.test(w));
    });
  return allValidNames ? segments : undefined;
}

function matchesDirectoryRecipients(args: {
  readonly text: string;
  readonly choices: ReadonlyArray<NewChatChoice>;
  readonly pickedKeys: ReadonlySet<string>;
  readonly allowAmpersand: boolean;
}): boolean {
  const { text, choices, pickedKeys, allowAmpersand } = args;
  const segments = splitRecipientSegments(text, choices);
  if (segments === undefined) return false;
  if (allowAmpersand && STANDALONE_AMP_RE.test(text)) return true;
  return segments.some((segment) => matchesUnpickedPerson(segment, choices, pickedKeys));
}

function toFilteredTail(args: {
  readonly picks: ReadonlyArray<NewChatChoice>;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly before: string;
  readonly after: string | undefined;
  readonly hasPendingJoin?: boolean | undefined;
}): ParsedNewChatPrompt {
  return {
    picks: args.picks,
    marks: args.marks,
    filter: args.before.toLowerCase(),
    ghost: "",
    inlineMessage: "",
    deferredMessage: args.after,
    hasPendingJoin: args.hasPendingJoin,
  };
}

function hasMultiSegmentExactPerson(
  text: string,
  choices: ReadonlyArray<NewChatChoice>,
  pickedKeys: ReadonlySet<string>,
): boolean {
  const segments = splitRecipientSegments(text, choices);
  return (
    segments !== undefined &&
    segments.length >= 2 &&
    segments.some((segment) => isExactPersonSegment(segment, choices, pickedKeys))
  );
}

/**
 * Classifies text after recognized person picks as either a pending recipient filter (for explicit
 * joins or directory-matched names) or an inline first message.
 */
export function parsePickedTail(args: {
  readonly picks: ReadonlyArray<NewChatChoice>;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly pickedKeys: ReadonlySet<string>;
  readonly choices: ReadonlyArray<NewChatChoice>;
  readonly rawAfter: string;
  readonly hasColon: boolean;
  readonly inlineMessage: string;
}): ParsedNewChatPrompt {
  const { picks, marks, pickedKeys, choices, rawAfter, hasColon, inlineMessage } = args;
  if (picks[0]?.kind !== "person" || hasColon) {
    return { picks, marks, filter: "", ghost: "", inlineMessage };
  }
  const joinMatch = EXPLICIT_JOIN_RE.exec(rawAfter);
  if (joinMatch !== null) {
    const { before, after } = splitAtColon(
      rawAfter.slice(joinMatch[0].length),
      EXPLICIT_COLON_SEP_RE,
    );
    return toFilteredTail({ picks, marks, before, after, hasPendingJoin: before.length === 0 });
  }
  const commaWithMatch = COMMA_WITH_RE.exec(rawAfter);
  if (commaWithMatch !== null) {
    const { before, after } = splitAtColon(rawAfter.slice(commaWithMatch[0].length));
    if (matchesDirectoryRecipients({ text: before, choices, pickedKeys, allowAmpersand: true })) {
      return toFilteredTail({ picks, marks, before, after });
    }
  }
  if (/^\s*,/.test(rawAfter)) {
    const tail = rawAfter.replace(/^\s*,\s*/, "");
    const number = splitAtColon(tail, EXPLICIT_COLON_SEP_RE);
    if (isNumberOfOne(number.before, choices, pickedKeys)) {
      return toFilteredTail({ picks, marks, ...number });
    }
    const { before, after } = splitAtColon(tail);
    const hasRecipientTail =
      after !== undefined || hasMultiSegmentExactPerson(before, choices, pickedKeys);
    if (
      hasRecipientTail &&
      matchesDirectoryRecipients({ text: before, choices, pickedKeys, allowAmpersand: true })
    ) {
      return toFilteredTail({ picks, marks, before, after });
    }
  }
  return { picks, marks, filter: "", ghost: "", inlineMessage };
}

function splitFilterSegments(filter: string): ReadonlyArray<string> {
  const clean = filter.replace(TRAILING_FILTER_JOIN_RE, "").trim();
  if (clean.length === 0) return [];
  return clean
    .split(FILTER_SEGMENT_SEP_RE)
    .map((part) => part.replace(/^(?:and|with)\s+/i, "").trim())
    .filter(Boolean);
}

function findSegmentSpans(
  text: string,
): ReadonlyArray<{ readonly start: number; readonly end: number; readonly text: string }> {
  const spans: Array<{ readonly start: number; readonly end: number; readonly text: string }> = [];
  let cursor = 0;
  for (const match of text.matchAll(FILTER_SEGMENT_SEP_GLOBAL_RE)) {
    const end = match.index;
    const part = text.slice(cursor, end).trim();
    if (part.length > 0) {
      const start = text.indexOf(part, cursor);
      spans.push({ start, end: start + part.length, text: part });
    }
    cursor = end + match[0].length;
  }
  const rest = text.slice(cursor).trim();
  if (rest.length > 0) {
    const start = text.indexOf(rest, cursor);
    spans.push({ start, end: start + rest.length, text: rest });
  }
  return spans;
}

/**
 * Replaces only the active unresolved segment in a multi-segment tail, keeping other unfinished
 * text.
 */
export function replaceActiveUnfinishedSegment(args: {
  readonly prompt: string;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly filter: string;
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly label: string;
}): string | undefined {
  const { prompt, marks, filter, allChoices, label } = args;
  if (splitFilterSegments(filter).length <= 1) return undefined;
  const lastEnd = marks.at(-1)?.[1] ?? 0;
  const rawSlice = prompt.slice(lastEnd);
  const leadingSpace = /^\s*/.exec(rawSlice)?.[0] ?? "";
  const rawAfter = `${leadingSpace}${splitInlineColon(rawSlice.trimStart()).tail}`;
  const leading = /^\s*(?:,?\s*(?:&|and|with)\b|,)\s*/i.exec(rawAfter)?.[0] ?? "";
  const body = rawAfter.slice(leading.length);
  const spans = findSegmentSpans(body);
  if (spans.length <= 1) return undefined;
  const target =
    spans.findLast((span) => !isExactPersonSegment(span.text, allChoices)) ?? spans.at(-1);
  if (target === undefined) return undefined;
  const nextBody = `${body.slice(0, target.start)}${label}${body.slice(target.end)}`;
  return `${prompt.slice(0, lastEnd)}${leading}${nextBody}`;
}

/** Picks the active unresolved segment from a multi-segment recipient filter. */
export function resolveActiveFilter(
  filter: string,
  hasPickedPeople: boolean,
  allChoices: ReadonlyArray<NewChatChoice>,
): string {
  if (!hasPickedPeople) return filter;
  const segments = splitFilterSegments(filter);
  return (
    segments.findLast((segment) => !isExactPersonSegment(segment, allChoices)) ??
    segments.at(-1) ??
    filter
  );
}

/** Ordered list of explicitly chosen people per folded full name, supporting multiple namesakes. */
export type PinnedPeopleByName = ReadonlyMap<string, ReadonlyArray<NewChatPersonOption>>;

function isWordTokenChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
}

function countFoldedOccurrences(
  foldedPrompt: string,
  token: string,
  requireBoundary: boolean,
): number {
  if (token.length === 0) return 0;
  let count = 0;
  let from = 0;
  while (from <= foldedPrompt.length - token.length) {
    const index = foldedPrompt.indexOf(token, from);
    if (index === -1) break;
    const isBounded =
      !requireBoundary ||
      (!isWordTokenChar(foldedPrompt[index - 1]) &&
        !isWordTokenChar(foldedPrompt[index + token.length]));
    if (isBounded) count += 1;
    from = index + token.length;
  }
  return count;
}

function countNameOccurrences(foldedPrompt: string, foldedName: string): number {
  const full = countFoldedOccurrences(foldedPrompt, foldedName, false);
  const short = foldedName.split(/\s+/)[0] ?? "";
  if (short.length === 0 || short === foldedName) return full;
  return Math.max(full, countFoldedOccurrences(foldedPrompt, short, true));
}

/** Trims or removes name-pinned people whose names appear fewer times in the prompt. */
export function prunePinnedByName(
  pinnedByName: PinnedPeopleByName,
  prompt: string,
): PinnedPeopleByName {
  if (pinnedByName.size === 0) return pinnedByName;
  const folded = foldSearch(prompt);
  let changed = false;
  const next = new Map<string, ReadonlyArray<NewChatPersonOption>>();
  for (const [name, people] of pinnedByName) {
    const count = countNameOccurrences(folded, name);
    if (count === 0) changed = true;
    else if (count < people.length) {
      next.set(name, people.slice(0, count));
      changed = true;
    } else next.set(name, people);
  }
  return changed ? next : pinnedByName;
}

function appendUniquePerson(list: Array<NewChatPersonOption>, person: NewChatPersonOption): void {
  if (!list.some((entry) => entry.id === person.id)) list.push(person);
}

/** Records an explicitly picked person for its folded name without clobbering same-name picks. */
export function recordPinnedByName(
  prev: PinnedPeopleByName,
  nextPrompt: string,
  person: NewChatPersonOption,
  seedPeople: ReadonlyArray<NewChatPersonOption> = [],
): PinnedPeopleByName {
  const next = new Map(prunePinnedByName(prev, nextPrompt));
  const key = foldSearch(person.name);
  const list = [...(next.get(key) ?? [])];
  for (const seed of seedPeople) appendUniquePerson(list, seed);
  appendUniquePerson(list, person);
  next.set(key, list);
  return next;
}

/** Rebuilds name-pinned people directly from the current picked people list. */
export function buildPinnedByName(
  people: ReadonlyArray<NewChatPersonOption> | null,
): PinnedPeopleByName {
  const next = new Map<string, Array<NewChatPersonOption>>();
  for (const person of people ?? []) {
    const key = foldSearch(person.name);
    const list = next.get(key) ?? [];
    appendUniquePerson(list, person);
    next.set(key, list);
  }
  return next;
}
