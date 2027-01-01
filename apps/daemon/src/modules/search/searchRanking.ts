import type { SearchAnswerView, SearchResultView } from "@airdust/contracts";

import { normalizeEmail } from "../chat/store/list/newChatSenders.ts";
import type { SearchContext } from "./SearchEngine.ts";
import {
  countMatchingWords,
  type KnownPerson,
  joinSamePeople,
  rankReach,
  stripHonorificWords,
} from "./searchPeople.ts";
import type { SearchReading } from "./searchReading.ts";
import { scoreSearchHit } from "./searchScoring.ts";
import type { SearchShelf } from "./searchShelf.ts";
import { foldText, matchesEverySearchTerm } from "./searchText.ts";

const ABOUT_THE_PERSON = 0.1;
const MAX_PER_GROUP = 4;
const MAX_PEOPLE = 6;
const MAX_FOUND_PEOPLE = 21;
/** More than anything else can score. */
const FIRST_OF_ALL = 1000;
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
    readonly workspaceName: string;
  }>;
  readonly accountIds: ReadonlySet<string>;
  /** The accounts in view without those that are only there for their chats. */
  readonly chosenAccountIds: ReadonlySet<string>;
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

/** Puts chats with the typed name, and messages with the words, before what only a name found. */
function prioritizeWholeChats(
  ones: ReadonlyArray<RankedResult>,
  isOnlyName: boolean,
): ReadonlyArray<RankedResult> {
  const goesFirst = (one: RankedResult) =>
    isOnlyName ? isWholeChat(one) : one.isFoundByName !== true;
  return [...ones.filter(goesFirst), ...ones.filter((one) => !goesFirst(one))];
}

/** Picks the best of a kind. The chats of people who are listed themselves are not listed again. */
function pickBest(
  ones: ReadonlyArray<RankedResult>,
  limit: number,
  isOnlyName: boolean,
  chatsOfPeople: ReadonlyArray<SearchResultView>,
): Array<RankedResult> {
  const others = ones.filter(({ result }) => !chatsOfPeople.includes(result));
  let pool = prioritizeWholeChats(others, isOnlyName);
  for (;;) {
    const candidate = pickSlots(pool, limit);
    const survivingWhole = candidate
      .map(({ result }) => result)
      .filter(({ kind, targetId }) => kind === "chat" && targetId === undefined);
    const listedChats = [...chatsOfPeople, ...survivingWhole];
    const nextPool = dropMessagesOfSurvivingChats(pool, listedChats, isOnlyName);
    if (nextPool.length === pool.length) return candidate;
    pool = nextPool;
  }
}

function limitOf(kind: SearchResultView["kind"], isOnlyGroup: boolean): number {
  if (isOnlyGroup) return MAX_IN_ONLY_GROUP;
  return kind === "person" ? MAX_PEOPLE : MAX_PER_GROUP;
}

/** Finds the chats of the people that will be listed. */
function findChatsOfPeople(
  found: ReadonlyArray<RankedResult>,
  limit: number,
): ReadonlyArray<SearchResultView> {
  const people = found.filter(({ result }) => result.kind === "person").slice(0, limit);
  const chatIds = new Set(people.map(({ result }) => result.chatId));
  return found
    .filter((one) => isWholeChat(one) && chatIds.has(one.result.chatId))
    .map(({ result }) => result);
}

/** Tells of a person with a chat what the chat would tell: when its last message was. */
function addLastMoment(
  result: SearchResultView,
  chatsOfPeople: ReadonlyArray<SearchResultView>,
): SearchResultView {
  if (result.kind !== "person" || result.chatId === undefined) return result;
  const chat = chatsOfPeople.find(({ chatId }) => chatId === result.chatId);
  return chat === undefined ? result : { ...result, note: chat.note, atMs: chat.atMs };
}

/** Groups ranked results by kind, placing an explicitly requested kind first. */
export function groupByKind(
  found: ReadonlyArray<RankedResult>,
  askedKind: SearchReading["kind"],
  isOnlyName = false,
): SearchAnswerView["groups"] {
  const groups = Map.groupBy(found, ({ result }) => result.kind);
  const isOnlyGroup = (kind: SearchResultView["kind"]) => groups.size === 1 || kind === askedKind;
  const chatsOfPeople = findChatsOfPeople(found, limitOf("person", isOnlyGroup("person")));
  const entries = Array.from(groups, ([kind, ones]) => ({
    kind,
    results: pickBest(ones, limitOf(kind, isOnlyGroup(kind)), isOnlyName, chatsOfPeople).map(
      ({ result }) => addLastMoment(result, chatsOfPeople),
    ),
  })).filter(({ results }) => results.length > 0);
  return askedKind === undefined
    ? entries
    : entries.toSorted((a, b) => Number(b.kind === askedKind) - Number(a.kind === askedKind));
}

/** Finds the copy of a chat that lists show, when Slack has it in several accounts. */
export function findShownCopy(
  {
    repeatedChats,
    shelf,
    accountIds,
  }: Pick<AnswerContext, "repeatedChats" | "shelf" | "accountIds">,
  chatId: string,
): string {
  const copies = repeatedChats.get(chatId);
  if (copies === undefined) return chatId;
  const inView = shelf.chats.filter(({ accountId }) => accountIds.has(accountId));
  return copies.find((copyId) => inView.some(({ id }) => id === copyId)) ?? chatId;
}

function toPersonResult(ctx: AnswerContext, person: KnownPerson): SearchResultView {
  const email = normalizeEmail(person.email);
  const isWithoutChat = person.source !== "mail" && person.chatId === undefined;
  const account = ctx.accounts.find(({ id }) => id === person.accountId);
  const workspaceName = isWithoutChat ? account?.workspaceName : undefined;
  return {
    id: `person:${person.accountId}:${person.subjectId}`,
    kind: "person",
    source: person.source,
    accountId: person.accountId,
    title: person.name,
    note: email ?? workspaceName ?? "",
    initials: person.initials,
    tint: person.tint,
    avatarUrl: ctx.findPicture(person.accountId, person.subjectId),
    email,
    chatId: person.chatId && findShownCopy(ctx, person.chatId),
    personId: person.source === "mail" ? undefined : person.personKey,
  };
}

const peopleByView = new WeakMap<
  ReadonlyArray<KnownPerson>,
  Map<string, ReadonlyArray<KnownPerson>>
>();

/** Lists those of the people on the shelf these accounts know, once for as long as it is the same. */
export function listPeopleInView(
  shelved: ReadonlyArray<KnownPerson>,
  accountIds: ReadonlySet<string>,
): ReadonlyArray<KnownPerson> {
  const views = peopleByView.get(shelved) ?? new Map<string, ReadonlyArray<KnownPerson>>();
  peopleByView.set(shelved, views);
  const viewKey = JSON.stringify([...accountIds]);
  const known = views.get(viewKey);
  if (known !== undefined) return known;
  const people = joinSamePeople(shelved.filter(({ accountId }) => accountIds.has(accountId)));
  views.set(viewKey, people);
  return people;
}

/**
 * Finds people by their name. Those from a chat app go before everything else. Those only known
 * from mail go last, as many are services, and so does everyone when the text was read as something
 * else, such as a day. A search for what someone wrote finds nobody.
 */
export function findPeople(ctx: AnswerContext): Array<RankedResult> {
  if (ctx.reading.when !== undefined || ctx.reading.isFromWho) return [];
  const named = ctx.people.filter(({ allNameWords }) =>
    allNameWords.some((words) => matchesEverySearchTerm(words.join(" "), ctx.terms)),
  );
  const reachable = named.toSorted((a, b) => rankReach(b) - rankReach(a));
  return reachable.slice(0, MAX_FOUND_PEOPLE).map((person, index) => {
    const result = toPersonResult(ctx, person);
    const goesFirst = person.source !== "mail" && ctx.asTypedScore === undefined;
    const score = (goesFirst ? FIRST_OF_ALL : 0) + 1 / (100 + index);
    return { id: result.id, key: result.id, score, result };
  });
}
