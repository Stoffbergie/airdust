import type { SearchAnswerView, SearchResultView } from "@airdust/contracts";

import type { SearchContext } from "./SearchEngine.ts";
import { countMatchingWords, stripHonorificWords } from "./searchPeople.ts";
import type { SearchReading } from "./searchReading.ts";
import { scoreSearchHit } from "./searchScoring.ts";
import type { SearchShelf } from "./searchShelf.ts";
import { foldText } from "./searchText.ts";

const ABOUT_THE_PERSON = 0.1;
const MAX_PER_GROUP = 4;
export const MAX_IN_ONLY_GROUP = 20;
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
function pickBest(ones: ReadonlyArray<RankedResult>, limit: number): Array<RankedResult> {
  const semantic = ones.filter(({ isAsTyped }) => !isAsTyped);
  const asTyped = ones.filter(({ isAsTyped }) => isAsTyped);
  const keptAsTyped = asTyped.slice(
    0,
    Math.max(MAX_AS_TYPED_IN_FULL_GROUP, limit - semantic.length),
  );
  const picked = new Set([...semantic.slice(0, limit - keptAsTyped.length), ...keptAsTyped]);
  return ones.filter((one) => picked.has(one));
}

/** Groups ranked results by kind, placing an explicitly requested kind first. */
export function groupByKind(
  found: ReadonlyArray<RankedResult>,
  askedKind: SearchReading["kind"],
): SearchAnswerView["groups"] {
  const groups = Map.groupBy(found, ({ result }) => result.kind);
  const entries = Array.from(groups, ([kind, ones]) => ({
    kind,
    results: pickBest(
      ones,
      groups.size === 1 || kind === askedKind ? MAX_IN_ONLY_GROUP : MAX_PER_GROUP,
    ).map(({ result }) => result),
  }));
  return askedKind === undefined
    ? entries
    : entries.toSorted((a, b) => Number(b.kind === askedKind) - Number(a.kind === askedKind));
}
