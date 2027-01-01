import type { DatabaseSync } from "node:sqlite";

import type { CloseSearchView, SearchAnswerView, SearchPartKind } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { sqlAll } from "../../store/queryRows.ts";
import { normalizeEmail } from "../chat/store/list/newChatSenders.ts";
import { mergeFoundCopies } from "../chat/store/list/repeatedChats.ts";
import { queryOwnMailAddresses } from "../mail/store/ownMail.ts";
import { readPeopleAndStrangers } from "../people/store/knownPeople.ts";
import { findMessages } from "./SearchMessageQuery.ts";
import { readNameWords } from "./searchNameWords.ts";
import {
  countCommaNameWords,
  countNameWords,
  findPeopleNamed,
  type KnownPerson,
  rankReach,
  senderTermsOf,
} from "./searchPeople.ts";
import {
  type AnswerContext,
  findPeople,
  findShownCopy,
  groupByKind,
  listPeopleInView,
  type RankedResult,
} from "./searchRanking.ts";
import { hasOnlySmallWords, readSearch, type SearchReading } from "./searchReading.ts";
import { prepareSearchShelf, readSearchShelf } from "./searchShelf.ts";
import { correctSpelling } from "./SearchSpelling.ts";
import { foldText, type SearchTerm } from "./searchText.ts";
import { findChats, findEvents, findFiles } from "./SearchThingQueries.ts";
import type { SearchClock } from "./searchTimeWords.ts";

const MAX_CLOSE_SEARCHES = 6;
const MAX_SPELLINGS = 2;
const LEAVE_OUT_ORDER: ReadonlyArray<SearchPartKind> = ["when", "kind", "who", "word"];
const TITLE_AS_TYPED = 0.08;
const TEXT_AS_TYPED = -0.08;
const ONLY_MEANING_AS_TYPED = -0.09;
const SPANS = ["week", "month"];

/** What the search window asks for. */
export interface SearchAnswerRequest {
  readonly query: string;
  /** The one account to look in besides the chats, or nothing for all of them. */
  readonly accountId?: string | undefined;
  readonly clock: SearchClock;
}

type ViewContext = Omit<
  AnswerContext,
  | "reading"
  | "terms"
  | "foldedTerms"
  | "isConnectionSearch"
  | "sharedTeamNames"
  | "narrowing"
  | "asTypedScore"
> & {
  readonly clock: SearchClock;
};

/**
 * Reads the accounts in view, which always has the chats and what was sent in them, as only the
 * search lists them all. A switched off account is in no view, also when it is asked for.
 */
function openView(
  db: DatabaseSync,
  { accountId, clock }: SearchAnswerRequest,
  isSuperseded: () => boolean,
): ViewContext {
  const startedAt = performance.now();
  const accounts = sqlAll<AnswerContext["accounts"][number]>(
    db,
    `SELECT id, seq, source, coalesce(nullif(label, ''), display_name) AS workspaceName
     FROM accounts
     WHERE enabled = 1 AND id NOT LIKE '%:detected' ORDER BY seq`,
  ).filter(({ id, source }) => (accountId ?? id) === id || isChatSource(source));
  const shelf = readSearchShelf(db);
  const accountIds = new Set(accounts.map(({ id }) => id));
  return {
    db,
    clock,
    nowMs: clock.nowMs,
    accounts,
    accountIds,
    chosenAccountIds: new Set([...accountIds].filter((id) => (accountId ?? id) === id)),
    ownAddresses: queryOwnMailAddresses(db),
    shelf,
    people: listPeopleInView(readPeopleAndStrangers(db), accountIds),
    repeatedChats: shelf.repeatedChats,
    findPicture: shelf.findPicture,
    isSuperseded,
    startedAt,
  };
}

function readQuery(view: ViewContext, query: string): SearchReading {
  return readSearch(query, {
    clock: view.clock,
    countNameWords: (words) => countNameWords(view.people, words),
    countCommaNameWords: (words) => countCommaNameWords(view.people, words),
  });
}

function toContext(view: ViewContext, reading: SearchReading, isTitleOnly = false): AnswerContext {
  const terms = reading.isFromWho ? reading.words : [...reading.who, ...reading.words];
  const filter = reading.isFromWho ? senderTermsOf(view.people, reading.who) : undefined;
  return {
    ...view,
    reading,
    terms,
    foldedTerms: terms.map((term) => foldText(term.text)),
    isConnectionSearch: false,
    sharedTeamNames: new Set(),
    narrowing: {
      sender: filter?.global ?? [],
      senderByAccount: filter?.byAccount,
      ranges: reading.when,
      isTitleOnly,
    },
  };
}

function runLanes(ctx: AnswerContext): Array<RankedResult> {
  const { kind } = ctx.reading;
  const isAsked = (one: SearchReading["kind"]) => kind === undefined || kind === one;
  return [
    ...findMessages(ctx),
    ...(isAsked("event") ? findEvents(ctx) : []),
    ...(isAsked("chat") ? findChats(ctx) : []),
    ...(isAsked("file") ? findFiles(ctx) : []),
    ...(isAsked("person") ? findPeople(ctx) : []),
  ];
}

/**
 * Finds what has the typed text itself, so that "call notes" also finds the message with those
 * words, although "call" names a kind of thing. A search with only a time or a kind gets those
 * first. One word, or only a time, is looked for in titles alone, as too many messages have it.
 */
function findAsTyped(
  view: ViewContext,
  reading: SearchReading,
  query: string,
): Array<RankedResult> {
  const text = foldText(query);
  const words: ReadonlyArray<SearchTerm> = [{ text, isPhrase: false }];
  const plain: SearchReading = {
    parts: [],
    words,
    who: [],
    isFromWho: false,
    when: undefined,
    kind: undefined,
    extension: undefined,
  };
  const hasOnlyMeaning = reading.words.length === 0 && reading.who.length === 0;
  const isOnlyTime = reading.parts.every(({ kind }) => kind === "when");
  const inTitle = {
    ...toContext(view, plain, true),
    asTypedScore: hasOnlyMeaning ? ONLY_MEANING_AS_TYPED : TITLE_AS_TYPED,
  };
  const inText = {
    ...toContext(view, plain),
    asTypedScore: hasOnlyMeaning ? ONLY_MEANING_AS_TYPED : TEXT_AS_TYPED,
  };
  const isInTitlesOnly = isOnlyTime || !text.includes(" ");
  return [...runLanes(inTitle), ...(isInTitlesOnly ? [] : findMessages(inText))];
}

function isOnlyNameQuery(reading: SearchReading): boolean {
  return reading.words.length === 0 && reading.when === undefined && reading.kind === undefined;
}

function shouldFindAsTyped({ isFromWho, when, kind }: SearchReading): boolean {
  return !isFromWho && (when === undefined) !== (kind === undefined);
}

function findAll(view: ViewContext, reading: SearchReading, query: string): Array<RankedResult> {
  if (reading.parts.length === 0) return [];
  const found = [
    ...runLanes(toContext(view, reading)),
    ...(shouldFindAsTyped(reading) ? findAsTyped(view, reading, query) : []),
  ].sort((a, b) => b.score - a.score);
  const byKey = new Map<string, RankedResult>();
  for (const one of found) if (!byKey.has(one.key)) byKey.set(one.key, one);
  return mergeFoundCopies([...byKey.values()], view.repeatedChats, (one) => one.result.chatId);
}

function toCloseSearch(
  view: ViewContext,
  query: string,
  leftOut?: CloseSearchView["leftOut"],
): Array<CloseSearchView> {
  if (query === "" || view.isSuperseded()) return [];
  const reading = readQuery(view, query);
  if (hasOnlySmallWords(reading)) return [];
  const found = findAll(view, reading, query);
  const grouped = groupByKind(found, reading.kind, isOnlyNameQuery(reading));
  const first = grouped[0]?.results[0];
  if (first === undefined) return [];
  const shown = grouped.reduce((total, group) => total + group.results.length, 0);
  return [
    {
      query,
      leftOut,
      first,
      count: shown,
      hasMore: found.length > shown,
    },
  ];
}

/** Spells the words of a search the way they are written in an account. */
function listSpellings(view: ViewContext, reading: SearchReading, query: string): Array<string> {
  const places = reading.parts.filter(({ kind }) => kind === "word");
  const spellings = new Set<string>();
  for (const { seq } of view.accounts) {
    if (view.isSuperseded() || spellings.size >= MAX_SPELLINGS) break;
    const corrected = correctSpelling(view.db, seq, reading.words);
    if (corrected === undefined) continue;
    let spelled = query;
    for (const [index, { start, end }] of [...places.entries()].toReversed()) {
      const word = corrected[index];
      if (word === undefined || word.text === reading.words[index]?.text) continue;
      spelled = `${spelled.slice(0, start)}${word.text}${spelled.slice(end)}`;
    }
    if (spelled !== query) spellings.add(spelled);
  }
  return [...spellings];
}

/** Tries the search spelled right, and then without each of its parts. */
function findCloseSearches(
  view: ViewContext,
  reading: SearchReading,
  query: string,
): Array<CloseSearchView> {
  const spelledRight = listSpellings(view, reading, query).flatMap((spelling) =>
    toCloseSearch(view, spelling),
  );
  const leaveOut = reading.parts
    .toSorted((a, b) => LEAVE_OUT_ORDER.indexOf(a.kind) - LEAVE_OUT_ORDER.indexOf(b.kind))
    .slice(0, MAX_CLOSE_SEARCHES);
  const shorter = leaveOut.flatMap(({ start, end }) => {
    const rest = `${query.slice(0, start)} ${query.slice(end)}`.replace(/\s+/g, " ").trim();
    return toCloseSearch(view, rest, { start, end });
  });
  return [...spelledRight, ...shorter];
}

/** Finishes the last word when it starts a first name, or "week" and "month" after "last". */
function completeQuery(
  view: ViewContext,
  reading: SearchReading,
  query: string,
): string | undefined {
  const [, before = "", typed = ""] = /(?:(\S+)\s+)?([^\s"]+)$/u.exec(query) ?? [];
  const start = foldText(typed);
  if (start === "" || start.length !== typed.length) return undefined;
  const finish = (word: string) => `${query}${word.slice(typed.length)}`;
  if (/^(last|this|next)$/i.test(before)) {
    const span = SPANS.find((word) => word.startsWith(start) && word !== start);
    if (span !== undefined) return finish(span);
  }
  const minLength = /^(from|by|with)$/i.test(before) ? 1 : 3;
  const known = reading.who.length > 0 && findPeopleNamed(view.people, reading.who).length > 0;
  if (known || start.length < minLength) return undefined;
  const person = view.people.find(({ nameWords: [first = ""], firstName }) => {
    const isLonger = first.startsWith(start) && first !== start;
    return isLonger && firstName.length === first.length;
  });
  return person && finish(person.firstName);
}

/** The chat of the only namesake, unless the addresses of the two say they are different people. */
function findChatOfSamePerson(
  person: KnownPerson,
  named: ReadonlyArray<KnownPerson>,
): string | undefined {
  const namesakes = named.filter((other) => other !== person && other.name === person.name);
  const [namesake] = namesakes;
  if (namesake === undefined || namesakes.length > 1) return undefined;
  const areBothKnown = person.email !== undefined && namesake.email !== undefined;
  return areBothKnown ? undefined : namesake.chatId;
}

function nameThePerson(
  view: ViewContext,
  { who }: SearchReading,
): Pick<SearchAnswerView, "person"> {
  const named = who.length === 0 ? [] : findPeopleNamed(view.people, who);
  const isInChosenAccount = ({ namesByAccount }: (typeof named)[number]) =>
    Number([...namesByAccount.keys()].some((id) => view.chosenAccountIds.has(id)));
  const byPreference = named.toSorted(
    (a, b) => isInChosenAccount(b) - isInChosenAccount(a) || rankReach(b) - rankReach(a),
  );
  const [person] = byPreference;
  if (person === undefined) return {};
  const foundChatId = person.chatId ?? findChatOfSamePerson(person, named);
  const chatId = foundChatId && findShownCopy(view, foundChatId);
  return { person: { name: person.name, email: normalizeEmail(person.email), chatId } };
}

/**
 * Answers what is typed in the search window, from the accounts in view only. Asked for nothing, as
 * when the window opens, it gets ready for the first letter.
 */
export function answerSearch(
  db: DatabaseSync,
  request: SearchAnswerRequest,
  isSuperseded: () => boolean = () => false,
): SearchAnswerView {
  const { query } = request;
  const nothing: SearchAnswerView = { query, parts: [], words: [], groups: [], close: [] };
  if (query.trim() === "") {
    prepareSearchShelf(db);
    readPeopleAndStrangers(db);
  }
  if (query.trim() === "" || isSuperseded()) return nothing;
  const view = openView(db, request, isSuperseded);
  const reading = readQuery(view, query);
  const found = findAll(view, reading, query);
  if (isSuperseded()) return nothing;
  return {
    query,
    parts: [...reading.parts],
    words: reading.words.map((term) => term.text),
    ...readNameWords(reading),
    completedQuery: completeQuery(view, reading, query),
    ...nameThePerson(view, reading),
    groups: groupByKind(found, reading.kind, isOnlyNameQuery(reading)),
    close: found.length === 0 ? findCloseSearches(view, reading, query) : [],
  };
}
