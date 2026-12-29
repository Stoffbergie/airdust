// @effect-diagnostics nodeBuiltinImport:off
import type { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import type { SearchHitView } from "@airdust/contracts";

import { excerpt } from "./scopedPages.ts";
import { readScopedItem } from "./ScopedReads.ts";
import { startNearMatch } from "./searchExcerpt.ts";
import { foldText, matchesEveryTerm, parseSearchTerms } from "./searchText.ts";

const PLACE_CHARS = 100;
const HAS_MORE_TEXT: ReadonlySet<SearchHitView["kind"]> = new Set(["mail", "note"]);

/** Reads all the text of a mail or note that was found, in the accounts that may be read. */
function readWholeText(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  id: string,
): string | undefined {
  const request = { id, offset: undefined, limit: undefined, isFull: true };
  const item = readScopedItem(db, accountIds, request);
  if (item?.kind === "note") return String(item["text"]);
  if (item?.kind !== "mail") return undefined;
  const [mail] = item["messages"] as ReadonlyArray<{ readonly text: string }>;
  return mail?.text;
}

/** Shows the place with the most of the terms, and one with what is further away. */
function excerptPlaces(text: string, foldedTerms: ReadonlyArray<string>): string {
  const nearest = startNearMatch(text, foldedTerms);
  const foldedText = foldText(text);
  const findMissing = (shown: string) =>
    foldedTerms.filter(
      (term) => !matchesEveryTerm(foldText(shown), [term]) && matchesEveryTerm(foldedText, [term]),
    );
  const whole = excerpt(nearest);
  if (findMissing(whole).length === 0) return whole;
  const first = excerpt(nearest, PLACE_CHARS);
  return `${first} ${excerpt(startNearMatch(text, findMissing(first)), PLACE_CHARS)}`;
}

/**
 * Shows of each result the part that has the words that were searched for. What only its beginning
 * is known of is read whole, one at a time so that nothing else has to wait.
 */
export async function excerptMatches(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  found: { readonly hits: ReadonlyArray<SearchHitView>; readonly query: string },
): Promise<ReadonlyMap<SearchHitView, string>> {
  const foldedTerms = parseSearchTerms(found.query).map(({ text }) => foldText(text));
  const excerpts = new Map<SearchHitView, string>();
  for (const hit of found.hits) {
    const isShown = hit.snippet !== "" && matchesEveryTerm(foldText(hit.snippet), foldedTerms);
    const readsMore = !isShown && HAS_MORE_TEXT.has(hit.kind);
    const whole = readsMore ? readWholeText(db, accountIds, hit.id) : undefined;
    excerpts.set(hit, excerptPlaces(whole ?? hit.snippet, foldedTerms));
    if (readsMore) await NodeTimersPromises.setImmediate();
  }
  return excerpts;
}
