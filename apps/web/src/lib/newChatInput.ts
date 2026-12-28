import type {
  NewChatChannelOption,
  NewChatPersonOption,
  NewChatTargetOption,
} from "@airdust/contracts";

import {
  choiceShortName,
  foldedToOriginalLength,
  foldSearch,
  matchesChoiceQuery,
  parseLongerChannelPrompt,
  parseLongerPersonPrompt,
  resolveGhostCompletion,
  splitInlineColon,
} from "./newChatSearch.ts";
import { parsePickedTail } from "./newChatTail.ts";

/** One selectable row in the New chat picker. */
export type NewChatChoice =
  | { readonly kind: "person"; readonly key: string; readonly person: NewChatPersonOption }
  | { readonly kind: "channel"; readonly key: string; readonly channel: NewChatChannelOption };

/** Parsed result of the top "Who do you want to talk to?" field. */
export interface ParsedNewChatPrompt {
  readonly picks: ReadonlyArray<NewChatChoice>;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly filter: string;
  readonly ghost: string;
  readonly inlineMessage: string;
  /** Message text after a `:` that follows an unfinished recipient filter, kept when picked. */
  readonly deferredMessage?: string | undefined;
  /** True when the prompt ends with an explicit recipient joiner (`and`, `with`, `&`). */
  readonly hasPendingJoin?: boolean | undefined;
}

/** Resolved destination for submitting New chat. */
export type NewChatDestination =
  | { readonly kind: "none" }
  | { readonly kind: "mismatch" }
  | { readonly kind: "channel"; readonly channel: NewChatChannelOption }
  | {
      readonly kind: "people";
      readonly people: ReadonlyArray<NewChatPersonOption>;
      readonly accountOptions: ReadonlyArray<NewChatTargetOption>;
      readonly selectedAccount: NewChatTargetOption;
      readonly sameConversation?: NewChatChannelOption | undefined;
    };

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}_-]/u.test(ch);
}

function skipSeparators(
  text: string,
  start: number,
): { readonly pos: number; readonly explicitJoin: boolean; readonly hitColon: boolean } {
  let pos = start;
  let explicitJoin = false;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === ":") return { pos, explicitJoin: false, hitColon: true };
    if (ch === " " || ch === "\t" || ch === ",") {
      pos += 1;
      continue;
    }
    if (ch === "&") {
      explicitJoin = true;
      pos += 1;
      continue;
    }
    const rest = text.slice(pos).toLowerCase();
    if (rest.startsWith("and") && !isWordChar(rest[3])) {
      explicitJoin = true;
      pos += 3;
      continue;
    }
    if (rest.startsWith("with") && !isWordChar(rest[4])) {
      explicitJoin = true;
      pos += 4;
      continue;
    }
    break;
  }
  return { pos, explicitJoin, hitColon: false };
}

/** The rest of a longer name, or of an address that starts like a name. */
const FIRST_NAME_GOES_ON_RE = /^(?:[\p{L}\p{N}_@+-]|\.[\p{L}\p{N}_])/u;

function matchPrefixLength(restFolded: string, candidate: string): number {
  const target = foldSearch(candidate);
  if (target.length === 0 || !restFolded.startsWith(target)) return 0;
  const after = restFolded.slice(target.length);
  const isAddressPossible = !target.includes(" ") && !target.startsWith("#");
  const goesOn = isAddressPossible ? FIRST_NAME_GOES_ON_RE.test(after) : isWordChar(after[0]);
  return goesOn ? 0 : target.length;
}

function choiceCandidates(
  choice: NewChatChoice,
): ReadonlyArray<{ readonly text: string; readonly exact: boolean }> {
  if (choice.kind === "channel") {
    return [
      { text: `#${choice.channel.name}`, exact: true },
      { text: choice.channel.name, exact: true },
    ];
  }
  return [
    { text: choice.person.name, exact: true },
    { text: choiceShortName(choice), exact: false },
  ];
}

function isBetterChoiceMatch(
  best: { readonly length: number; readonly exact: boolean } | undefined,
  length: number,
  exact: boolean,
): boolean {
  if (length <= 0) return false;
  if (best === undefined) return true;
  return length > best.length || (length === best.length && exact && !best.exact);
}

function findAmbiguousChannelNames(choices: ReadonlyArray<NewChatChoice>): ReadonlySet<string> {
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const choice of choices) {
    if (choice.kind !== "channel") continue;
    const name = foldSearch(choice.channel.name);
    if (seen.has(name)) ambiguous.add(name);
    else seen.add(name);
  }
  return ambiguous;
}

function matchChoiceAt(args: {
  readonly rest: string;
  readonly choices: ReadonlyArray<NewChatChoice>;
  readonly pickedKeys: ReadonlySet<string>;
  readonly allowsChannel: boolean;
  readonly ambiguousChannels: ReadonlySet<string>;
}): { readonly choice: NewChatChoice; readonly length: number } | undefined {
  const { rest, choices, pickedKeys, allowsChannel, ambiguousChannels } = args;
  const restFolded = foldSearch(rest);
  let best:
    | { readonly choice: NewChatChoice; readonly length: number; readonly exact: boolean }
    | undefined;
  for (const choice of choices) {
    if (pickedKeys.has(choice.key)) continue;
    if (choice.kind === "channel" && !allowsChannel) continue;
    for (const { text, exact } of choiceCandidates(choice)) {
      const length = matchPrefixLength(restFolded, text);
      if (isBetterChoiceMatch(best, length, exact)) best = { choice, length, exact };
    }
  }
  if (best === undefined) return undefined;
  if (
    best.choice.kind === "channel" &&
    ambiguousChannels.has(foldSearch(best.choice.channel.name))
  ) {
    return undefined;
  }
  return { choice: best.choice, length: foldedToOriginalLength(rest, best.length) };
}

/** Strips only the separator (`:` or `,`) and whitespace before an inline first message. */
export function stripLeadingMessageSeparator(raw: string): string {
  return raw.replace(/^\s*[:,]?\s*/, "");
}

function stripLeadingFilterJoin(raw: string): string {
  const hasComma = /^\s*,/.test(raw);
  const trimmed = raw.replace(/^\s*,?\s*/, "");
  const lower = trimmed.toLowerCase();
  if (trimmed.startsWith("&")) return trimmed.slice(1).trimStart();
  if (lower.startsWith("and") && !isWordChar(lower[3])) return trimmed.slice(3).trimStart();
  if (!hasComma && lower.startsWith("with") && !isWordChar(lower[4])) {
    return trimmed.slice(4).trimStart();
  }
  return trimmed;
}

function isContinuedByRecipientTail(
  tail: string,
  choices: ReadonlyArray<NewChatChoice>,
  pickedKeys: ReadonlySet<string>,
  ambiguousChannels: ReadonlySet<string>,
): boolean {
  const trimmed = tail.trimStart();
  if (trimmed.length === 0) return true;
  if (/^[,:&]/.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("and") && !isWordChar(lower[3])) return true;
  if (lower.startsWith("with") && !isWordChar(lower[4])) return true;
  return (
    matchChoiceAt({
      rest: trimmed,
      choices,
      pickedKeys,
      allowsChannel: false,
      ambiguousChannels,
    }) !== undefined
  );
}

function parseLeadingPicks(value: string, choices: ReadonlyArray<NewChatChoice>) {
  const picks: Array<NewChatChoice> = [];
  const marks: Array<readonly [number, number]> = [];
  const pickedKeys = new Set<string>();
  const ambiguousChannels = findAmbiguousChannelNames(choices);
  let pos = 0;
  for (;;) {
    const sep = skipSeparators(value, pos);
    if (sep.hitColon || picks[0]?.kind === "channel") break;
    const hit = matchChoiceAt({
      rest: value.slice(sep.pos),
      choices,
      pickedKeys,
      allowsChannel: picks.length === 0,
      ambiguousChannels,
    });
    if (hit === undefined) break;
    const afterEnd = sep.pos + hit.length;
    if (
      picks.length >= 1 &&
      !sep.explicitJoin &&
      !isContinuedByRecipientTail(
        value.slice(afterEnd),
        choices,
        new Set([...pickedKeys, hit.choice.key]),
        ambiguousChannels,
      )
    ) {
      break;
    }
    picks.push(hit.choice);
    pickedKeys.add(hit.choice.key);
    marks.push([sep.pos, afterEnd]);
    pos = afterEnd;
  }
  return { picks, marks, pickedKeys, pos };
}

function parseUnpickedPrompt(
  value: string,
  choices: ReadonlyArray<NewChatChoice>,
  cursorAtEnd: boolean,
): ParsedNewChatPrompt {
  const trimmed = value.trim();
  const split = splitInlineColon(trimmed);
  const hasDeferred = split.deferredMessage !== undefined && split.tail.length > 0;
  const filterText = hasDeferred ? split.tail : trimmed;
  const deferredMessage = hasDeferred ? split.deferredMessage : undefined;
  const like =
    filterText.length > 0 ? choices.filter((choice) => matchesChoiceQuery(choice, filterText)) : [];
  const ghost =
    !hasDeferred && like.length > 0
      ? resolveGhostCompletion({
          like,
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
    ...(deferredMessage !== undefined && deferredMessage.length > 0 ? { deferredMessage } : {}),
  };
}

/**
 * Splits the top prompt into recognized people/channel picks, highlight spans, filter, ghost, and
 * first message.
 */
export function parseNewChatPrompt(
  value: string,
  choices: ReadonlyArray<NewChatChoice>,
  cursorAtEnd: boolean,
): ParsedNewChatPrompt {
  const { picks, marks, pickedKeys, pos } = parseLeadingPicks(value, choices);
  const rawAfter = value.slice(pos);
  const hasColon = /^\s*:/.test(rawAfter);
  const continued =
    parseLongerChannelPrompt({ value, picks, rawAfter, hasColon, choices, cursorAtEnd }) ??
    parseLongerPersonPrompt({ value, picks, marks, rawAfter, hasColon, choices, cursorAtEnd });
  if (continued !== undefined) return continued;
  if (picks.length === 0) return parseUnpickedPrompt(value, choices, cursorAtEnd);
  const filterText = !hasColon ? stripLeadingFilterJoin(rawAfter).trim() : rawAfter.trim();
  const canFilter =
    !hasColon && filterText.length > 0 && picks[0]?.kind !== "channel" && !/\s/.test(filterText);
  const like = canFilter
    ? choices.filter(
        (choice) =>
          !pickedKeys.has(choice.key) &&
          choice.kind !== "channel" &&
          matchesChoiceQuery(choice, filterText),
      )
    : [];
  if (like.length > 0) {
    const ghost = resolveGhostCompletion({
      like,
      allChoices: choices,
      filter: filterText,
      value,
      cursorAtEnd,
    });
    return { picks, marks, filter: filterText.toLowerCase(), ghost, inlineMessage: "" };
  }
  return parsePickedTail({
    picks,
    marks,
    pickedKeys,
    choices,
    rawAfter,
    hasColon,
    inlineMessage: stripLeadingMessageSeparator(rawAfter),
  });
}
