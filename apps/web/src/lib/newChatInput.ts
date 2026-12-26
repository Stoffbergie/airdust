import type {
  NewChatChannelOption,
  NewChatDirectoryView,
  NewChatPersonOption,
  NewChatTargetOption,
} from "@airdust/contracts";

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

/** Lists all people first, then non-group channels, as flat choices for the picker. */
export function listNewChatChoices(directory: NewChatDirectoryView): ReadonlyArray<NewChatChoice> {
  return [
    ...directory.people.map((person): NewChatChoice => ({
      kind: "person",
      key: `p:${person.id}`,
      person,
    })),
    ...directory.channels
      .filter((channel) => !channel.isGroup)
      .map((channel): NewChatChoice => ({ kind: "channel", key: `c:${channel.id}`, channel })),
  ];
}

function choiceName(choice: NewChatChoice): string {
  return choice.kind === "person" ? choice.person.name : choice.channel.name;
}

/** Short label written into the prompt when clicking a row or pressing Tab. */
function choiceShortName(choice: NewChatChoice): string {
  if (choice.kind === "channel") return choice.channel.name;
  return choice.person.name.split(" ")[0] || choice.person.name;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[a-z0-9_-]/i.test(ch);
}

function skipSeparators(text: string, start: number): number {
  let pos = start;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === " " || ch === "\t" || ch === "," || ch === "&") {
      pos += 1;
      continue;
    }
    const rest = text.slice(pos).toLowerCase();
    if (rest.startsWith("and") && !isWordChar(rest[3])) {
      pos += 3;
      continue;
    }
    if (rest.startsWith("with") && !isWordChar(rest[4])) {
      pos += 4;
      continue;
    }
    break;
  }
  return pos;
}

function matchPrefixLength(restLower: string, candidate: string): number {
  const target = candidate.toLowerCase();
  if (target.length === 0 || !restLower.startsWith(target)) return 0;
  return isWordChar(restLower[target.length]) ? 0 : target.length;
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

function matchChoiceAt(
  rest: string,
  choices: ReadonlyArray<NewChatChoice>,
  pickedKeys: ReadonlySet<string>,
  allowsChannel: boolean,
): { readonly choice: NewChatChoice; readonly length: number } | undefined {
  const restLower = rest.toLowerCase();
  let best:
    | { readonly choice: NewChatChoice; readonly length: number; readonly exact: boolean }
    | undefined;
  for (const choice of choices) {
    if (pickedKeys.has(choice.key) || (choice.kind === "channel" && !allowsChannel)) continue;
    for (const { text, exact } of choiceCandidates(choice)) {
      const length = matchPrefixLength(restLower, text);
      if (isBetterChoiceMatch(best, length, exact)) best = { choice, length, exact };
    }
  }
  return best;
}

/** Tests whether any word of a person or channel name starts with the query. */
export function matchesChoiceQuery(choice: NewChatChoice, query: string): boolean {
  if (query.length === 0) return true;
  const normalized = query.startsWith("#") ? query.slice(1) : query;
  if (normalized.length === 0) return choice.kind === "channel";
  return choiceName(choice)
    .toLowerCase()
    .split(/[\s-]+/)
    .some((word) => word.startsWith(normalized));
}

function stripLeadingRemainder(raw: string): string {
  let pos = 0;
  while (pos < raw.length && /[\s,:&]/.test(raw[pos] ?? "")) pos += 1;
  const afterSep = raw.slice(pos);
  const lower = afterSep.toLowerCase();
  if (lower.startsWith("and") && !isWordChar(lower[3])) {
    return afterSep.slice(3).replace(/^\s+/, "");
  }
  if (lower.startsWith("with") && !isWordChar(lower[4])) {
    return afterSep.slice(4).replace(/^\s+/, "");
  }
  return afterSep;
}

function parseLeadingPicks(value: string, choices: ReadonlyArray<NewChatChoice>) {
  const picks: Array<NewChatChoice> = [];
  const marks: Array<readonly [number, number]> = [];
  const pickedKeys = new Set<string>();
  let pos = 0;
  for (;;) {
    const start = skipSeparators(value, pos);
    if (picks[0]?.kind === "channel") break;
    const hit = matchChoiceAt(value.slice(start), choices, pickedKeys, picks.length === 0);
    if (hit === undefined) break;
    picks.push(hit.choice);
    pickedKeys.add(hit.choice.key);
    marks.push([start, start + hit.length]);
    pos = start + hit.length;
  }
  return { picks, marks, pickedKeys, pos };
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
  const remainder = stripLeadingRemainder(value.slice(pos));
  const trimmed = remainder.trim().toLowerCase();
  const canFilter = trimmed.length > 0 && !/\s/.test(trimmed) && picks[0]?.kind !== "channel";
  const like = canFilter
    ? choices.filter(
        (choice) =>
          !pickedKeys.has(choice.key) &&
          !(picks.length > 0 && choice.kind === "channel") &&
          matchesChoiceQuery(choice, trimmed),
      )
    : [];
  if (like.length > 0) {
    const guess = like.find((c) => choicePromptLabel(c, choices).toLowerCase().startsWith(trimmed));
    const ghost =
      guess !== undefined && cursorAtEnd && !/\s$/.test(value)
        ? choicePromptLabel(guess, choices).slice(trimmed.length)
        : "";
    return { picks, marks, filter: trimmed, ghost, inlineMessage: "" };
  }
  if (picks.length === 0) {
    return { picks, marks, filter: trimmed, ghost: "", inlineMessage: "" };
  }
  const inlineMessage =
    remainder.length > 0 ? remainder.charAt(0).toUpperCase() + remainder.slice(1) : "";
  return { picks, marks, filter: "", ghost: "", inlineMessage };
}

/** Short label written into the prompt, disambiguating people who share a first name. */
function choicePromptLabel(
  choice: NewChatChoice,
  allChoices?: ReadonlyArray<NewChatChoice>,
): string {
  const short = choiceShortName(choice);
  if (choice.kind !== "person" || allChoices === undefined) return short;
  const lower = short.toLowerCase();
  const hasCollision = allChoices.some(
    (other) =>
      other.kind === "person" &&
      other.key !== choice.key &&
      choiceShortName(other).toLowerCase() === lower,
  );
  return hasCollision ? choice.person.name : short;
}

/** Joins picked names in plain English, using full names when first names collide. */
export function formatPickedNames(
  picks: ReadonlyArray<NewChatChoice>,
  allChoices?: ReadonlyArray<NewChatChoice>,
): string {
  const names = picks.map((pick) => choicePromptLabel(pick, allChoices));
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

function findSameConversation(
  directory: NewChatDirectoryView,
  people: ReadonlyArray<NewChatPersonOption>,
  accountId: string,
): NewChatChannelOption | undefined {
  const targetIds = new Set(
    people
      .map((person) => person.targets.find((t) => t.accountId === accountId)?.personId)
      .filter((id): id is string => id !== undefined),
  );
  if (targetIds.size !== people.length || targetIds.size < 2) return undefined;
  return directory.channels.find(
    (ch) =>
      ch.accountId === accountId &&
      ch.memberPersonIds.length === targetIds.size &&
      ch.memberPersonIds.every((id) => targetIds.has(id)),
  );
}

/** Resolves which account, conversation, or existing channel/group matches the current picks. */
export function resolveNewChatDestination(
  directory: NewChatDirectoryView,
  picks: ReadonlyArray<NewChatChoice>,
  highlighted: NewChatChoice | undefined,
  chosenAccountId: string | null,
): NewChatDestination {
  const fallback = highlighted !== undefined ? [highlighted] : [];
  const who = picks.length > 0 ? picks : fallback;
  if (who.length === 0) return { kind: "none" };
  const [first] = who;
  if (first?.kind === "channel") return { kind: "channel", channel: first.channel };
  const people = who
    .filter(
      (item): item is Extract<NewChatChoice, { readonly kind: "person" }> => item.kind === "person",
    )
    .map((item) => item.person);
  const [lead, ...others] = people;
  if (lead === undefined) return { kind: "none" };
  const commonAccounts = lead.targets.filter((target) =>
    others.every((other) => other.targets.some((t) => t.accountId === target.accountId)),
  );
  if (commonAccounts.length === 0) return { kind: "mismatch" };
  const selectedAccount =
    commonAccounts.find((t) => t.accountId === chosenAccountId) ?? commonAccounts[0];
  if (selectedAccount === undefined) return { kind: "mismatch" };
  const sameConversation =
    people.length >= 2
      ? findSameConversation(directory, people, selectedAccount.accountId)
      : undefined;
  return {
    kind: "people",
    people,
    accountOptions: commonAccounts,
    selectedAccount,
    sameConversation,
  };
}

/** Human-readable status shown at the right of a person row when unchecked. */
export function describeNewChatPresence(person: NewChatPersonOption): string {
  switch (person.presence) {
    case "online":
      return "Online";
    case "idle":
      return "Away";
    case "busy":
      return "Busy";
    case "meeting":
      return "In a meeting";
    case "offline":
      return "Offline";
    case "unknown":
      return person.targets.length === 1 ? (person.targets[0]?.workspaceName ?? "") : "";
  }
}
