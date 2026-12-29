import type { SearchAnswerView, SearchResultView } from "@airdust/contracts";

import type { SearchContext } from "./SearchEngine.ts";
import {
  countMatchingWords,
  type KnownPerson,
  joinSamePeople,
  stripHonorificWords,
} from "./searchPeople.ts";
import type { SearchReading } from "./searchReading.ts";
import { scoreSearchHit } from "./searchScoring.ts";
import type { SearchShelf } from "./searchShelf.ts";
import { foldText, matchesEverySearchTerm } from "./searchText.ts";

const ABOUT_THE_PERSON = 0.1;
const MAX_PER_GROUP = 4;
const MAX_IN_ONLY_GROUP = 20;
const MAX_AS_TYPED_IN_FULL_GROUP = 2;

/** Shared inputs for every part of one search from the window. */
export interface AnswerContext extends SearchContext {
  readonly reading: SearchReading;
  /** The accounts in view. Nothing outside them is found. */
  readonly accounts: ReadonlyArray<{
    readonly id: string;
    readonly seq: number;
    readonly source: string;
  }>;
  readonly accountIds: ReadonlySet<string>;
  readonly ownAddresses: ReadonlySet<string>;
  readonly shelf: SearchShelf;
  /** The people the accounts in view know, the one heard from last first. */
  readonly people: ReadonlyArray<KnownPerson>;
  readonly isSuperseded: () => boolean;
  /** What a result scores extra when it is looked for with the typed text as it is. */
  readonly asTypedScore?: number | undefined;
}

/** One result and how well it matches. Results with the same key are one thing. */
export interface RankedResult {
  readonly id: string;
  readonly key: string;
  readonly score: number;
  /** Whether it has the typed text as it is, whatever those words were read as. */
  readonly isAsTyped?: boolean | undefined;
  /** Whether a chat message was found by the names of its writer and chat, not by its text. */
  readonly isFoundByName?: boolean | undefined;
  readonly result: SearchResultView;
}

/** Whether someone is the person the search names. */
export function isNamedPerson({ reading }: AnswerContext, name: string): boolean {
  if (reading.who.length === 0) return false;
  const typed = reading.who.map((term) => foldText(term.text));
  const raw = foldText(name).split(" ");
  const stripped = stripHonorificWords(raw);
  return (
    countMatchingWords(raw, typed) === typed.length ||
    countMatchingWords(stripped, typed) === typed.length
  );
}

/** Combines what a search asks for with how close to now a result is. */
export function rankResult(
  ctx: AnswerContext,
  result: SearchResultView,
  found: {
    readonly key?: string | undefined;
    readonly sender: string;
    readonly rankIndex: number;
    readonly bm25?: number | undefined;
    readonly isFoundByName?: boolean | undefined;
  },
): RankedResult {
  const score = scoreSearchHit({
    ...found,
    createdAt: result.atMs ?? 0,
    nowMs: ctx.nowMs,
    foldedTerms: ctx.foldedTerms,
    title: result.title,
  });
  return {
    id: result.id,
    key: found.key ?? result.id,
    score:
      score + (ctx.asTypedScore ?? 0) + (isNamedPerson(ctx, found.sender) ? ABOUT_THE_PERSON : 0),
    isAsTyped: ctx.asTypedScore !== undefined,
    isFoundByName: found.isFoundByName,
    result,
  };
}

/** Gives each result at least the score of every one listed after it, so that they stay in order. */
export function keepOrder(results: ReadonlyArray<RankedResult>): Array<RankedResult> {
  let highestLater = 0;
  const ordered = results.toReversed().map((one) => {
    highestLater = Math.max(one.score, highestLater);
    return { ...one, score: highestLater };
  });
  return ordered.toReversed();
}

/** Picks the best ones, and keeps some room for what has the typed text itself. */
function pickSlots(ones: ReadonlyArray<RankedResult>, limit: number): Array<RankedResult> {
  const semantic = ones.filter(({ isAsTyped }) => !isAsTyped);
  const asTyped = ones.filter(({ isAsTyped }) => isAsTyped);
  const keptAsTyped = asTyped.slice(
    0,
    Math.max(MAX_AS_TYPED_IN_FULL_GROUP, limit - semantic.length),
  );
  const picked = new Set([...semantic.slice(0, limit - keptAsTyped.length), ...keptAsTyped]);
  return ones.filter((one) => picked.has(one));
}

function dropMessagesOfSurvivingChats(
  pool: ReadonlyArray<RankedResult>,
  survivingWhole: ReadonlyArray<SearchResultView>,
  isOnlyName: boolean,
): ReadonlyArray<RankedResult> {
  if (survivingWhole.length === 0) return pool;
  const lastMessageAt = new Map(survivingWhole.map(({ chatId, atMs }) => [chatId, atMs]));
  const droppedChats = new Set<string>();
  return pool.filter(({ isFoundByName, result }) => {
    const { kind, targetId, chatId, atMs, threadParentId } = result;
    if (kind !== "chat" || targetId === undefined || chatId === undefined) return true;
    if (!lastMessageAt.has(chatId)) return true;
    if (isOnlyName || isFoundByName === true) return false;
    if (threadParentId !== undefined) return true;
    if (lastMessageAt.get(chatId) !== atMs || droppedChats.has(chatId)) return true;
    droppedChats.add(chatId);
    return false;
  });
}

function isWholeChat({ result }: RankedResult): boolean {
  return result.kind === "chat" && result.targetId === undefined;
}

/** Puts chats with the typed name before the messages that only a name found. */
function prioritizeWholeChats(
  ones: ReadonlyArray<RankedResult>,
  isOnlyName: boolean,
): ReadonlyArray<RankedResult> {
  if (!ones.some(isWholeChat)) return ones;
  const goesFirst = (one: RankedResult) =>
    isOnlyName ? isWholeChat(one) : one.isFoundByName !== true;
  return [...ones.filter(goesFirst), ...ones.filter((one) => !goesFirst(one))];
}

function pickBest(
  ones: ReadonlyArray<RankedResult>,
  limit: number,
  isOnlyName: boolean,
): Array<RankedResult> {
  let pool = prioritizeWholeChats(ones, isOnlyName);
  for (;;) {
    const candidate = pickSlots(pool, limit);
    const survivingWhole = candidate
      .map(({ result }) => result)
      .filter(({ kind, targetId }) => kind === "chat" && targetId === undefined);
    const nextPool = dropMessagesOfSurvivingChats(pool, survivingWhole, isOnlyName);
    if (nextPool.length === pool.length) return candidate;
    pool = nextPool;
  }
}

/** Groups ranked results by kind, placing an explicitly requested kind first. */
export function groupByKind(
  found: ReadonlyArray<RankedResult>,
  askedKind: SearchReading["kind"],
  isOnlyName = false,
): SearchAnswerView["groups"] {
  const groups = Map.groupBy(found, ({ result }) => result.kind);
  const entries = Array.from(groups, ([kind, ones]) => ({
    kind,
    results: pickBest(
      ones,
      groups.size === 1 || kind === askedKind ? MAX_IN_ONLY_GROUP : MAX_PER_GROUP,
      isOnlyName,
    ).map(({ result }) => result),
  }));
  return askedKind === undefined
    ? entries
    : entries.toSorted((a, b) => Number(b.kind === askedKind) - Number(a.kind === askedKind));
}

function toPersonResult(ctx: AnswerContext, person: KnownPerson): SearchResultView {
  return {
    id: `person:${person.accountId}:${person.subjectId}`,
    kind: "person",
    source: person.source,
    accountId: person.accountId,
    title: person.name,
    note: person.email ?? "",
    initials: person.initials,
    tint: person.tint,
    avatarUrl: ctx.findPicture(person.accountId, person.subjectId),
    email: person.email,
    chatId: person.chatId,
  };
}

const peopleByView = new WeakMap<SearchShelf, Map<string, ReadonlyArray<KnownPerson>>>();

/** Lists the people these accounts know, once for as long as the shelf stays the same. */
export function listPeopleInView(
  shelf: SearchShelf,
  accountIds: ReadonlySet<string>,
): ReadonlyArray<KnownPerson> {
  const views = peopleByView.get(shelf) ?? new Map<string, ReadonlyArray<KnownPerson>>();
  peopleByView.set(shelf, views);
  const viewKey = JSON.stringify([...accountIds]);
  const known = views.get(viewKey);
  if (known !== undefined) return known;
  const people = joinSamePeople(shelf.people.filter(({ accountId }) => accountIds.has(accountId)));
  views.set(viewKey, people);
  return people;
}

/**
 * Finds people by their name. They go after everything else, as a person has no time. A search for
 * what someone wrote finds nobody.
 */
export function findPeople(ctx: AnswerContext): Array<RankedResult> {
  if (ctx.reading.when !== undefined || ctx.reading.isFromWho) return [];
  return ctx.people
    .filter(({ allNameWords }) =>
      allNameWords.some((words) => matchesEverySearchTerm(words.join(" "), ctx.terms)),
    )
    .slice(0, 21)
    .map((person, index) => {
      const result = toPersonResult(ctx, person);
      return { id: result.id, key: result.id, score: 1 / (100 + index), result };
    });
}
