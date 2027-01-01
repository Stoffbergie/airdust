import type { GlobalSearchResponse } from "@airdust/contracts";

import {
  dropQuestionWords,
  findTopic,
  isQuestion,
  listShorterSearches,
} from "../agents/scoped/scopedSearchWords.ts";
import { listOtherSpellings, readAlternatives } from "./searchAlternatives.ts";
import { foldText } from "./searchText.ts";

type FindByWords = (query: string) => Promise<GlobalSearchResponse>;

/** What was found, with which words, and the one that had to be left out for that. */
interface FoundByWords {
  readonly found: GlobalSearchResponse;
  readonly words: string;
  readonly leftOut?: string | undefined;
}

function hasFound({ bestMatch, channels, attachments }: GlobalSearchResponse): boolean {
  return bestMatch !== undefined || channels.length + attachments.length > 0;
}

/** Puts what has this title before the rest of what was found, or gives nothing without one. */
function putTitleFirst(
  found: GlobalSearchResponse,
  title: string,
): GlobalSearchResponse | undefined {
  const wanted = foldText(title);
  const hits = found.bestMatch === undefined ? [] : [found.bestMatch, ...found.related];
  const titled = hits.find((hit) => foldText(hit.title).includes(wanted));
  if (titled === undefined) return undefined;
  return { ...found, bestMatch: titled, related: hits.filter((hit) => hit !== titled) };
}

/**
 * Searches for all words, then for those that are more than a question, then for one less. Of a
 * question that is no title only what it is about counts, as any long text has its other words.
 */
async function findWithMostWords(query: string, find: FindByWords): Promise<FoundByWords> {
  const topic = isQuestion(query) ? findTopic(query) : "";
  const words = topic === "" ? dropQuestionWords(query) : topic;
  if (topic !== "") {
    const title = `"${query.replaceAll('"', "")}"`;
    const titled = putTitleFirst(await find(title), query);
    if (titled !== undefined) return { found: titled, words: title };
  }
  const first = topic === "" ? query : topic;
  const firstFound = await find(first);
  if (hasFound(firstFound)) return { found: firstFound, words: first };
  const found = words === first ? firstFound : await find(words);
  if (hasFound(found)) return { found, words };
  const shorter = await Promise.all(
    listShorterSearches(words).map(async ({ query: fewer, leftOut }) => ({
      found: await find(fewer),
      words: fewer,
      leftOut,
    })),
  );
  const [best] = shorter
    .filter((one) => hasFound(one.found))
    .toSorted((a, b) => (b.found.bestMatch?.score ?? 0) - (a.found.bestMatch?.score ?? 0));
  return best ?? { found, words };
}

function listHits({ bestMatch, related }: GlobalSearchResponse) {
  return bestMatch === undefined ? [] : [bestMatch, ...related];
}

/** Puts the hits together with the best first, and a mail conversation once. */
function uniteHits(all: ReadonlyArray<GlobalSearchResponse>) {
  const shown = new Set<string>();
  return all
    .flatMap(listHits)
    .toSorted((a, b) => b.score - a.score)
    .filter(({ id, mailThreadId = id }) => {
      const isNew = !shown.has(mailThreadId);
      shown.add(mailThreadId);
      return isNew;
    });
}

function uniteById<Item extends { readonly id: string }>(
  lists: ReadonlyArray<ReadonlyArray<Item>>,
): ReadonlyArray<Item> {
  return [...new Map(lists.flat().map((item) => [item.id, item])).values()];
}

/** Puts what several searches found together, the best first. */
function unite(all: readonly [GlobalSearchResponse, ...Array<GlobalSearchResponse>]) {
  if (all.length === 1) return all[0];
  const [bestMatch, ...related] = uniteHits(all);
  return {
    ...all[0],
    query: all.map(({ query }) => query).join(" "),
    bestMatch,
    related,
    mayHaveMore: all.some(({ mayHaveMore }) => mayHaveMore === true),
    channels: uniteById(all.map(({ channels }) => channels)),
    attachments: uniteById(all.map(({ attachments }) => attachments)).toSorted(
      (a, b) => b.atMs - a.atMs,
    ),
  };
}

/** Leaves out what other searches found. Of a conversation by mail they can find another mail. */
function leaveOutFound(
  found: GlobalSearchResponse,
  unwanted: ReadonlyArray<GlobalSearchResponse>,
): GlobalSearchResponse {
  const left = new Set(
    unwanted.flatMap((one) => [
      ...listHits(one).flatMap(({ id, mailThreadId }) => [id, mailThreadId]),
      ...[...one.channels, ...one.attachments].map(({ id }) => id),
    ]),
  );
  const isWanted = ({ id }: { readonly id: string }) => !left.has(id);
  const [bestMatch, ...related] = listHits(found).filter(
    (hit) => isWanted(hit) && (hit.mailThreadId === undefined || !left.has(hit.mailThreadId)),
  );
  return {
    ...found,
    bestMatch,
    related,
    channels: found.channels.filter(isWanted),
    attachments: found.attachments.filter(isWanted),
  };
}

/**
 * Finds what was asked for, with `OR` between alternatives and `-` before a word that must not be
 * in it. Numbers and references are found in their other spelling as well.
 */
export async function findAsked(query: string, search: FindByWords): Promise<FoundByWords> {
  const find: FindByWords = async (words) => {
    const others = listOtherSpellings(words).map(async (one) => search(one));
    return unite(await Promise.all([search(words), ...others]));
  };
  const { alternatives, unwanted } = readAlternatives(query);
  const [firstOne, ...rest] = alternatives;
  const first = await findWithMostWords(firstOne, find);
  const others = await Promise.all(rest.map(async (one) => findWithMostWords(one, find)));
  const all = [first, ...others].filter((one) => hasFound(one.found));
  const whole = all.filter(({ leftOut }) => leftOut === undefined);
  const [best = first, ...alsoFound] = whole.length > 0 ? whole : all.slice(0, 1);
  const found = unite([best.found, ...alsoFound.map((one) => one.found)]);
  if (unwanted.length === 0) return { ...best, found };
  const searched = [best, ...alsoFound].map((one) => one.words);
  const withUnwanted = await Promise.all(
    searched.flatMap((words) => unwanted.map(async (word) => find(`${words} ${word}`))),
  );
  const left = leaveOutFound(found, withUnwanted);
  return hasFound(left) ? { ...best, found: left } : { found: left, words: best.words };
}
