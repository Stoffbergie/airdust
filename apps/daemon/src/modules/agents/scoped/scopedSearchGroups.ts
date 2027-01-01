import type { SearchHitView } from "@airdust/contracts";

import type { RepeatedChats } from "../../chat/store/list/repeatedChats.ts";
import type { SearchLimits } from "../../search/searchNarrowing.ts";
import { parseSearchTerms } from "../../search/searchText.ts";

/** A result, and how many there are in the same chat. */
export interface HitGroup {
  readonly hit: SearchHitView;
  readonly count: number;
}

/** How many results there are of each kind, and whether the search itself stopped before the end. */
export interface FoundCounts {
  readonly kinds: ReadonlyArray<readonly [SearchHitView["kind"], number]>;
  readonly isCut: boolean;
}

/** Leaves out an event that a calendar of another account has as well. */
export function leaveOutTwinEvents(
  hits: ReadonlyArray<SearchHitView>,
): ReadonlyArray<SearchHitView> {
  const firstAccounts = new Map<string, string>();
  return hits.filter(({ kind, atMs, title, accountId }) => {
    if (kind !== "calendar") return true;
    const key = `${String(Math.floor((atMs ?? 0) / 1000))} ${title.trim().replace(/\s+/g, " ")}`;
    const firstAccount = firstAccounts.get(key) ?? accountId;
    firstAccounts.set(key, firstAccount);
    return firstAccount === accountId;
  });
}

/** Whether a search was for words only, and not for a person, a chat or links. */
export function isForWords(
  query: string,
  limits: Pick<SearchLimits, "from" | "people" | "chatIds" | "hasLink">,
): boolean {
  if (limits.hasLink === true) return false;
  const place = limits.from ?? limits.people ?? limits.chatIds;
  return parseSearchTerms(query).length > 0 && place === undefined;
}

export function listEach(hits: ReadonlyArray<SearchHitView>): ReadonlyArray<HitGroup> {
  return hits.map((hit) => ({ hit, count: 1 }));
}

/** Gives the best result of each chat, in the order they came. */
export function groupByChat(
  hits: ReadonlyArray<SearchHitView>,
  repeatedChats: RepeatedChats,
): ReadonlyArray<HitGroup> {
  const nameGroup = ({ id, kind, channelId }: SearchHitView) =>
    kind !== "channel" || channelId === undefined
      ? id
      : (repeatedChats.get(channelId)?.[0] ?? channelId);
  return [...Map.groupBy(hits, nameGroup).values()].flatMap(([hit, ...others]) =>
    hit === undefined ? [] : [{ hit, count: others.length + 1 }],
  );
}

/** Counts results by their kind, the most first. */
export function countKinds(hits: ReadonlyArray<SearchHitView>): FoundCounts["kinds"] {
  return [...Map.groupBy(hits, ({ kind }) => kind)]
    .map(([kind, ofKind]) => [kind, ofKind.length] as const)
    .toSorted(([, a], [, b]) => b - a);
}
