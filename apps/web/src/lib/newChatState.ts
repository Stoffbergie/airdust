import { useRef, useState } from "react";

import type {
  NewChatChannelOption,
  NewChatDirectoryView,
  NewChatPersonOption,
} from "@airdust/contracts";

import {
  type NewChatChoice,
  type ParsedNewChatPrompt,
  stripLeadingMessageSeparator,
} from "./newChatInput.ts";
import {
  choicePromptLabel,
  foldSearch,
  isPinnedChannelWorkspaceFilter,
  splitInlineColon,
} from "./newChatSearch.ts";
import {
  buildPinnedByName,
  type PinnedPeopleByName,
  recordPinnedByName,
  replaceActiveUnfinishedSegment,
} from "./newChatTail.ts";
import { nextPickedChoices } from "./useNewChatSubmit.ts";

/** Lists all people first, then channels and named groups, as flat choices for the picker. */
export function listNewChatChoices(directory: NewChatDirectoryView): ReadonlyArray<NewChatChoice> {
  return [
    ...directory.people.map((person): NewChatChoice => ({
      kind: "person",
      key: `p:${person.id}`,
      person,
    })),
    ...directory.channels.map((channel): NewChatChoice => ({
      kind: "channel",
      key: `c:${channel.id}`,
      channel,
    })),
  ];
}

/** Joins picked names in plain English, using full names when first names collide. */
function formatPickedNames(
  picks: ReadonlyArray<NewChatChoice>,
  allChoices?: ReadonlyArray<NewChatChoice>,
): string {
  const names = picks.map((pick) => choicePromptLabel(pick, allChoices));
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

export function readPinnedSuffix(
  value: string,
  prefix: string,
  allowHash = true,
): string | undefined {
  if (prefix.length === 0) return undefined;
  const lower = value.toLowerCase();
  const candidates = allowHash
    ? [prefix.toLowerCase(), `#${prefix.toLowerCase()}`]
    : [prefix.toLowerCase()];
  const boundary = allowHash ? /^[\s,:]/ : /^[\s,:&]/;
  for (const candidate of candidates) {
    if (!lower.startsWith(candidate)) continue;
    const rest = value.slice(candidate.length);
    if (rest.length === 0 || boundary.test(rest)) return rest;
  }
  return undefined;
}

export function isChannelPinActive(
  prompt: string,
  pinned: NewChatChannelOption | null,
  rawParsed: ParsedNewChatPrompt,
  allChoices: ReadonlyArray<NewChatChoice>,
): boolean {
  if (pinned === null) return false;
  const suffix = readPinnedSuffix(prompt, pinned.name);
  if (suffix === undefined) return false;
  const firstPick = rawParsed.picks[0];
  const firstMark = rawParsed.marks[0];
  if (firstPick?.kind === "channel" && firstMark !== undefined) {
    const matched = prompt.slice(firstMark[0], firstMark[1]).replace(/^#/, "");
    if (foldSearch(matched) !== foldSearch(pinned.name)) return false;
  }
  const beforeColon = splitInlineColon(prompt.trim()).tail;
  const normalizedPrompt = foldSearch(beforeColon.replace(/^#/, ""));
  const normalizedPin = foldSearch(pinned.name);
  const suffixBeforeColon = splitInlineColon(suffix).tail;
  if (normalizedPrompt.length > normalizedPin.length && !/^\s*[:,]/.test(suffix)) {
    const pinnedStillMatches = isPinnedChannelWorkspaceFilter(pinned, suffixBeforeColon);
    const matchesOtherChannel = allChoices.some(
      (choice) =>
        choice.kind === "channel" &&
        choice.channel.id !== pinned.id &&
        ((foldSearch(choice.channel.name).length > normalizedPin.length &&
          foldSearch(choice.channel.name).startsWith(normalizedPrompt)) ||
          (!pinnedStillMatches &&
            foldSearch(choice.channel.name) === normalizedPin &&
            isPinnedChannelWorkspaceFilter(choice.channel, suffixBeforeColon))),
    );
    if (matchesOtherChannel) return false;
  }
  return true;
}

export function usePromptFields() {
  const [prompt, setPrompt] = useState("");
  const [isPromptTouched, setIsPromptTouched] = useState(false);
  const [cursorAtEnd, setCursorAtEnd] = useState(true);
  const [ownMessage, setOwnMessage] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [chosenAccountId, setChosenAccountId] = useState<string | null>(null);
  const [pinnedExisting, setPinnedExisting] = useState<NewChatChannelOption | null>(null);
  const [pinnedPeople, setPinnedPeople] = useState<ReadonlyArray<NewChatPersonOption> | null>(null);
  const [pinnedByName, setPinnedByName] = useState<PinnedPeopleByName>(() => new Map());
  const [pinnedPrefix, setPinnedPrefix] = useState("");
  const promptRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  return {
    prompt,
    setPrompt,
    isPromptTouched,
    setIsPromptTouched,
    cursorAtEnd,
    setCursorAtEnd,
    ownMessage,
    setOwnMessage,
    activeKey,
    setActiveKey,
    chosenAccountId,
    setChosenAccountId,
    pinnedExisting,
    setPinnedExisting,
    pinnedPeople,
    setPinnedPeople,
    pinnedByName,
    setPinnedByName,
    pinnedPrefix,
    setPinnedPrefix,
    promptRef,
    mirrorRef,
    messageRef,
  };
}

export type PromptFields = ReturnType<typeof usePromptFields>;

function syncChosenAccount(
  fields: PromptFields,
  nextPicksCount: number,
  nextPeople: ReadonlyArray<NewChatPersonOption> | null,
): void {
  if (nextPicksCount === 0) {
    fields.setChosenAccountId(null);
    return;
  }
  if (fields.chosenAccountId !== null || nextPeople?.length !== 1) return;
  const [only] = nextPeople;
  if (only !== undefined && only.targets.length === 1) {
    fields.setChosenAccountId(only.targets[0]?.accountId ?? null);
  }
}

function finishPromptChoice(
  fields: PromptFields,
  nextPrompt: string,
  activeKey: string | null,
  setError: (message: string | null) => void,
): void {
  fields.setPrompt(nextPrompt);
  fields.setCursorAtEnd(true);
  fields.setActiveKey(activeKey);
  setError(null);
  fields.promptRef.current?.focus({ preventScroll: true });
}

export function applyChoiceToggle(args: {
  readonly fields: PromptFields;
  readonly activePinnedChannel: NewChatChannelOption | null;
  readonly allChoices: ReadonlyArray<NewChatChoice>;
  readonly effectivePicks: ReadonlyArray<NewChatChoice>;
  readonly pickedKeys: ReadonlySet<string>;
  readonly filter: string;
  readonly marks: ReadonlyArray<readonly [number, number]>;
  readonly choice: NewChatChoice;
  readonly setError: (message: string | null) => void;
}): void {
  const { fields, activePinnedChannel, allChoices, effectivePicks, pickedKeys, choice, setError } =
    args;
  const isUnpickingPinned =
    activePinnedChannel !== null &&
    choice.kind === "channel" &&
    choice.channel.id === activePinnedChannel.id;
  if (choice.kind === "person" && !pickedKeys.has(choice.key)) {
    const inPlace = replaceActiveUnfinishedSegment({
      prompt: fields.prompt,
      marks: args.marks,
      filter: args.filter,
      allChoices,
      label: choicePromptLabel(choice, allChoices),
    });
    if (inPlace !== undefined) {
      const targetName = foldSearch(choice.person.name);
      const seed = effectivePicks
        .filter(
          (pick): pick is Extract<NewChatChoice, { readonly kind: "person" }> =>
            pick.kind === "person" && foldSearch(pick.person.name) === targetName,
        )
        .map((pick) => pick.person);
      fields.setPinnedByName((prev) => recordPinnedByName(prev, inPlace, choice.person, seed));
      finishPromptChoice(fields, inPlace, choice.key, setError);
      return;
    }
  }
  const nextPicks = isUnpickingPinned ? [] : nextPickedChoices(effectivePicks, pickedKeys, choice);
  const nextChannel =
    nextPicks.length === 1 && nextPicks[0]?.kind === "channel" ? nextPicks[0].channel : null;
  const nextPeople =
    nextChannel === null && nextPicks.length > 0
      ? nextPicks
          .filter(
            (item): item is Extract<NewChatChoice, { readonly kind: "person" }> =>
              item.kind === "person",
          )
          .map((item) => item.person)
      : null;
  const nextPrompt = formatPickedNames(nextPicks, allChoices);
  syncChosenAccount(fields, nextPicks.length, nextPeople);
  fields.setPinnedExisting(nextChannel);
  fields.setPinnedPeople(nextPeople);
  fields.setPinnedByName(buildPinnedByName(nextPeople));
  fields.setPinnedPrefix(nextPrompt);
  finishPromptChoice(fields, nextPrompt, choice.key, setError);
}

function stripUnmarkedPromptTail(
  fields: PromptFields,
  marks: ReadonlyArray<readonly [number, number]>,
): void {
  const lastMark = marks.at(-1);
  if (lastMark !== undefined) {
    fields.setPrompt(fields.prompt.slice(0, lastMark[1]));
    return;
  }
  const split = splitInlineColon(fields.prompt);
  if (split.deferredMessage !== undefined && split.tail.length > 0) fields.setPrompt(split.tail);
}

export function stripInlineMessageFromPrompt(args: {
  readonly fields: PromptFields;
  readonly activePinnedChannel: NewChatChannelOption | null;
  readonly effectivePicksCount: number;
  readonly inlineMessage: string;
  readonly marks: ReadonlyArray<readonly [number, number]>;
}): void {
  const { fields, activePinnedChannel, effectivePicksCount, inlineMessage, marks } = args;
  if (inlineMessage.length === 0) return;
  if (activePinnedChannel !== null) {
    const suffix = readPinnedSuffix(fields.prompt, activePinnedChannel.name);
    if (suffix !== undefined && suffix.trim().length > 0) {
      fields.setPrompt(fields.prompt.slice(0, fields.prompt.length - suffix.length));
    }
    return;
  }
  const lastMark = marks.at(-1);
  if (
    fields.pinnedPeople !== null &&
    fields.pinnedPrefix.length > 0 &&
    effectivePicksCount === fields.pinnedPeople.length &&
    (lastMark === undefined || lastMark[1] <= fields.pinnedPrefix.length)
  ) {
    const suffix = readPinnedSuffix(fields.prompt, fields.pinnedPrefix, false);
    if (suffix !== undefined && suffix.trim().length > 0) {
      fields.setPrompt(fields.prompt.slice(0, fields.prompt.length - suffix.length));
      return;
    }
  }
  stripUnmarkedPromptTail(fields, marks);
}

export function resolveInlineMessage(
  prompt: string,
  pinnedExisting: NewChatChannelOption | null,
  fallback: string,
): string {
  const suffix =
    pinnedExisting === null ? undefined : readPinnedSuffix(prompt, pinnedExisting.name);
  if (suffix === undefined || pinnedExisting === null) return fallback;
  const split = splitInlineColon(suffix);
  if (isPinnedChannelWorkspaceFilter(pinnedExisting, split.tail)) {
    return split.deferredMessage ?? "";
  }
  return stripLeadingMessageSeparator(suffix);
}

export function applyExistingChannel(
  fields: PromptFields,
  channel: NewChatChannelOption,
  setError: (message: string | null) => void,
): void {
  fields.setPinnedExisting(channel);
  fields.setPinnedPeople(null);
  fields.setPinnedByName(new Map());
  fields.setPinnedPrefix(channel.name);
  finishPromptChoice(fields, channel.name, channel.isGroup ? null : `c:${channel.id}`, setError);
}
