import type { NewChatChoice, ParsedNewChatPrompt } from "./newChatInput.ts";
import { hasPhone, isWholePhone } from "./newChatPhones.ts";

/** Returns the short display name (first word for a person, channel name for a channel). */
export function choiceShortName(choice: NewChatChoice): string {
  if (choice.kind === "channel") return choice.channel.name;
  return choice.person.name.split(" ")[0] || choice.person.name;
}

/** Short label written into the prompt, disambiguating people who share a first name. */
export function choicePromptLabel(
  choice: NewChatChoice,
  allChoices?: ReadonlyArray<NewChatChoice>,
): string {
  const short = choiceShortName(choice);
  if (choice.kind !== "person" || allChoices === undefined) return short;
  const folded = foldSearch(short);
  const hasCollision = allChoices.some(
    (other) =>
      other.kind === "person" &&
      other.key !== choice.key &&
      foldSearch(choiceShortName(other)) === folded,
  );
  return hasCollision ? choice.person.name : short;
}

/** Normalizes text for case- and diacritic-insensitive prefix search. */
export function foldSearch(text: string): string {
  return text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
}

/** Maps a folded character length back to the exact code-unit index in the original string. */
export function foldedToOriginalLength(raw: string, foldedTargetLen: number): number {
  let index = 0;
  let foldedCount = 0;
  while (index < raw.length && foldedCount < foldedTargetLen) {
    const codePoint = raw.codePointAt(index);
    const step = codePoint !== undefined && codePoint > 0xffff ? 2 : 1;
    foldedCount += foldSearch(raw.slice(index, index + step)).length;
    index += step;
  }
  while (index < raw.length) {
    const codePoint = raw.codePointAt(index);
    const step = codePoint !== undefined && codePoint > 0xffff ? 2 : 1;
    if (!/^\p{M}$/u.test(raw.slice(index, index + step))) break;
    index += step;
  }
  return index;
}

function tokenizeParts(parts: ReadonlyArray<string>): ReadonlyArray<string> {
  const tokens: Array<string> = [];
  for (const part of parts) {
    for (const word of foldSearch(part).split(/\s+/).filter(Boolean)) {
      tokens.push(word);
      if (word.includes("-")) tokens.push(...word.split("-").filter(Boolean));
    }
  }
  return tokens;
}

function searchTokensForChoice(choice: NewChatChoice): ReadonlyArray<string> {
  const parts =
    choice.kind === "channel"
      ? [choice.channel.name, choice.channel.workspaceName]
      : [
          choice.person.name,
          choice.person.email ?? "",
          ...choice.person.targets.map((target) => target.workspaceName),
        ];
  return tokenizeParts(parts);
}

function queryTerms(query: string): ReadonlyArray<string> {
  const normalized = query.startsWith("#") ? query.slice(1) : query;
  return foldSearch(normalized).split(/\s+/).filter(Boolean);
}

/** Tests whether a segment already matches a person's full or short name in the directory. */
export function isExactPersonSegment(
  segment: string,
  choices: ReadonlyArray<NewChatChoice>,
  excludedKeys?: ReadonlySet<string>,
): boolean {
  const folded = foldSearch(segment.trim());
  if (folded.length === 0) return false;
  return choices.some(
    (choice) =>
      choice.kind === "person" &&
      excludedKeys?.has(choice.key) !== true &&
      (foldSearch(choice.person.name) === folded || foldSearch(choiceShortName(choice)) === folded),
  );
}

/** Tests whether every query term prefix-matches a person's name or email (not workspace name). */
export function matchesPersonNameOrEmail(
  person: Extract<NewChatChoice, { readonly kind: "person" }>["person"],
  query: string,
): boolean {
  const terms = queryTerms(query);
  if (terms.length === 0) return false;
  const tokens = tokenizeParts([person.name, person.email ?? ""]);
  return terms.every((term) => tokens.some((token) => token.startsWith(term)));
}

/**
 * Tests whether every query term matches a choice (allowing substrings inside channel/workspace
 * names).
 */
export function matchesChoiceQuery(choice: NewChatChoice, query: string): boolean {
  if (query.length === 0) return true;
  if (query.startsWith("#") && choice.kind !== "channel") return false;
  const terms = queryTerms(query);
  if (terms.length === 0) return !query.startsWith("#") || choice.kind === "channel";
  const tokens = searchTokensForChoice(choice);
  if (choice.kind === "channel") {
    return terms.every((term) => tokens.some((token) => token.includes(term)));
  }
  return (
    hasPhone(choice.person, query) ||
    terms.every((term) => tokens.some((token) => token.startsWith(term)))
  );
}

/**
 * Ranks whole numbers and name-prefix matches first, word-prefix matches second, and mid-word
 * substrings last.
 */
export function rankChoiceMatch(choice: NewChatChoice, query: string): number {
  const normalized = foldSearch(query.trim().replace(/^#/, ""));
  if (normalized.length === 0) return 0;
  if (choice.kind === "person" && isWholePhone(choice.person, query)) return 0;
  const name = choice.kind === "channel" ? choice.channel.name : choice.person.name;
  if (foldSearch(name).startsWith(normalized)) return 0;
  const terms = queryTerms(query);
  const tokens = searchTokensForChoice(choice);
  return terms.every((term) => tokens.some((token) => token.startsWith(term))) ? 1 : 2;
}

function listLongerChannelMatches(
  choices: ReadonlyArray<NewChatChoice>,
  value: string,
  matchedName: string,
): ReadonlyArray<NewChatChoice> {
  const normalized = foldSearch(value.trim().replace(/^#/, ""));
  const matchedLen = foldSearch(matchedName).length;
  if (normalized.length <= matchedLen) return [];
  return choices.filter(
    (choice) =>
      choice.kind === "channel" &&
      foldSearch(choice.channel.name).length > matchedLen &&
      foldSearch(choice.channel.name).startsWith(normalized),
  );
}

function listChannelWorkspaceMatches(
  choices: ReadonlyArray<NewChatChoice>,
  channelName: string,
  suffix: string,
): ReadonlyArray<NewChatChoice> {
  const terms = foldSearch(suffix).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const targetName = foldSearch(channelName);
  return choices.filter((choice) => {
    if (choice.kind !== "channel" || foldSearch(choice.channel.name) !== targetName) return false;
    const tokens = tokenizeParts([choice.channel.workspaceName]);
    return terms.every((term) => tokens.some((token) => token.includes(term)));
  });
}

function listLongerPersonMatches(
  choices: ReadonlyArray<NewChatChoice>,
  tail: string,
  matchedText: string,
  excludedKeys: ReadonlySet<string>,
): ReadonlyArray<Extract<NewChatChoice, { readonly kind: "person" }>> {
  const normalized = foldSearch(tail.trim());
  const matchedLen = foldSearch(matchedText).length;
  if (normalized.length <= matchedLen) return [];
  return choices.filter(
    (choice): choice is Extract<NewChatChoice, { readonly kind: "person" }> =>
      choice.kind === "person" &&
      !excludedKeys.has(choice.key) &&
      foldSearch(choice.person.name).length > matchedLen &&
      foldSearch(choice.person.name).startsWith(normalized),
  );
}

/** Resolves inline ghost completion text when the caret is at the end of a partial filter. */
export function resolveGhostCompletion(args: {
  readonly like: ReadonlyArray<NewChatChoice>;
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly filter: string;
  readonly value: string;
  readonly cursorAtEnd: boolean;
}): string {
  const { like, allChoices, filter, value, cursorAtEnd } = args;
  if (!cursorAtEnd || /\s$/.test(value)) return "";
  const hasHash = filter.startsWith("#");
  const foldedFilter = foldSearch(filter);
  const guess = like.find((choice) => {
    const label = choicePromptLabel(choice, allChoices);
    return foldSearch(hasHash ? `#${label}` : label).startsWith(foldedFilter);
  });
  if (guess === undefined) return "";
  const full = hasHash
    ? `#${choicePromptLabel(guess, allChoices)}`
    : choicePromptLabel(guess, allChoices);
  return full.slice(foldedToOriginalLength(full, foldedFilter.length));
}

/** Keeps channel typing in filter mode when extra text extends a channel name or its workspace. */
export function parseLongerChannelPrompt(args: {
  readonly value: string;
  readonly picks: ReadonlyArray<NewChatChoice>;
  readonly rawAfter: string;
  readonly hasColon: boolean;
  readonly choices: ReadonlyArray<NewChatChoice>;
  readonly cursorAtEnd: boolean;
}): ParsedNewChatPrompt | undefined {
  const { value, picks, rawAfter, hasColon, choices, cursorAtEnd } = args;
  const only = picks.length === 1 ? picks[0] : undefined;
  const trimmedAfter = rawAfter.trim();
  if (only?.kind !== "channel" || hasColon || trimmedAfter === "" || /^\s*,/.test(rawAfter)) {
    return undefined;
  }
  const { tail: filterText, deferredMessage } = splitInlineColon(value.trim());
  const deferred =
    deferredMessage !== undefined && deferredMessage.length > 0 ? { deferredMessage } : {};
  const longer = listLongerChannelMatches(choices, filterText, only.channel.name);
  if (longer.length > 0) {
    const ghost =
      deferredMessage === undefined
        ? resolveGhostCompletion({
            like: longer,
            allChoices: choices,
            filter: filterText,
            value,
            cursorAtEnd,
          })
        : "";
    return {
      picks: [],
      marks: [],
      filter: filterText.toLowerCase(),
      ghost,
      inlineMessage: "",
      ...deferred,
    };
  }
  const afterBeforeColon = splitInlineColon(trimmedAfter).tail;
  if (listChannelWorkspaceMatches(choices, only.channel.name, afterBeforeColon).length === 0) {
    return undefined;
  }
  return {
    picks: [],
    marks: [],
    filter: filterText.toLowerCase(),
    ghost: "",
    inlineMessage: "",
    ...deferred,
  };
}

const INLINE_MESSAGE_COLON_RE = /(?<!\d):(?!\/\/)\s*|(?<=\d):(?!\/\/|\d)\s*/;

export function splitInlineColon(rawTail: string): {
  readonly tail: string;
  readonly deferredMessage: string | undefined;
} {
  const match = INLINE_MESSAGE_COLON_RE.exec(rawTail);
  if (match === null) return { tail: rawTail, deferredMessage: undefined };
  return {
    tail: rawTail.slice(0, match.index).trim(),
    deferredMessage: rawTail.slice(match.index + match[0].length).trim(),
  };
}

/** Keeps person typing in filter mode when trailing text continues a longer full name. */
export function parseLongerPersonPrompt(args: {
  readonly value: string;
  readonly picks: ReadonlyArray<NewChatChoice>;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly rawAfter: string;
  readonly hasColon: boolean;
  readonly choices: ReadonlyArray<NewChatChoice>;
  readonly cursorAtEnd: boolean;
}): ParsedNewChatPrompt | undefined {
  const { value, picks, marks, rawAfter, hasColon, choices, cursorAtEnd } = args;
  const lastPick = picks.at(-1);
  const lastMark = marks.at(-1);
  if (
    lastPick?.kind !== "person" ||
    lastMark === undefined ||
    hasColon ||
    rawAfter.trim() === "" ||
    /^\s*,/.test(rawAfter)
  ) {
    return undefined;
  }
  const { tail, deferredMessage } = splitInlineColon(value.slice(lastMark[0]).trim());
  const earlierPicks = picks.slice(0, -1);
  const excludedKeys = new Set(earlierPicks.map((item) => item.key));
  const longer = listLongerPersonMatches(
    choices,
    tail,
    value.slice(lastMark[0], lastMark[1]),
    excludedKeys,
  );
  if (longer.length === 0) return undefined;
  const first = longer[0]?.person.name ?? "";
  const canGhost = deferredMessage === undefined && cursorAtEnd && !/\s$/.test(value);
  const ghost = canGhost ? first.slice(foldedToOriginalLength(first, foldSearch(tail).length)) : "";
  return {
    picks: earlierPicks,
    marks: marks.slice(0, -1),
    filter: tail.toLowerCase(),
    ghost,
    inlineMessage: "",
    ...(deferredMessage !== undefined ? { deferredMessage } : {}),
  };
}

/**
 * Tests whether a space-separated suffix on a pinned channel filters its workspace rather than
 * being a message.
 */
export function isPinnedChannelWorkspaceFilter(
  pinned: Extract<NewChatChoice, { readonly kind: "channel" }>["channel"],
  suffix: string,
): boolean {
  if (/^\s*[:,]/.test(suffix)) return false;
  const terms = foldSearch(suffix).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return false;
  const tokens = tokenizeParts([pinned.workspaceName]);
  return terms.every((term) => tokens.some((token) => token.includes(term)));
}
