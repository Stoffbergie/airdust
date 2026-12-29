import type { SearchContext } from "./SearchEngine.ts";
import type { SearchTerm } from "./searchText.ts";
import type { TimeRange } from "./searchTimeWords.ts";

/** What a search from the window limits its results to, besides its words. */
export interface SearchNarrowing {
  /** Typed sender phrase and known addresses safe to match across every account. */
  readonly sender: ReadonlyArray<SearchTerm>;
  /** Display-name aliases applied only when searching the account where they belong. */
  readonly senderByAccount?: ReadonlyMap<string, ReadonlyArray<SearchTerm>> | undefined;
  /** The whole address that was given for the sender. Its words are also in a longer one. */
  readonly address?: string | undefined;
  /** The person's own addresses, when only what they wrote themself is wanted. */
  readonly mine?: ReadonlySet<string> | undefined;
  /** The times it can be from, or nothing for any time. */
  readonly ranges: ReadonlyArray<TimeRange> | undefined;
  /** Whether only a title can match. */
  readonly isTitleOnly: boolean;
}

/** SQL that is true for a moment in one of the times a search is limited to. */
export function buildRangeCondition(
  column: string,
  ranges: ReadonlyArray<TimeRange> | undefined,
): string {
  if (ranges === undefined) return "TRUE";
  const isInside = ranges.map(
    ({ fromMs, toMs }) => `(${column} >= ${String(fromMs)} AND ${column} < ${String(toMs)})`,
  );
  return `(${isInside.join(" OR ")})`;
}

/** The address SQL can compare. It knows no other small letters than those of plain text. */
export function readComparableAddress(
  narrowing: Pick<SearchNarrowing, "address"> | undefined,
): string | undefined {
  const address = narrowing?.address;
  return address !== undefined && /^[!-~]+$/.test(address) ? address : undefined;
}

/** Leaves out what somebody else wrote, and mail from another address than the one asked for. */
export function limitToWriter({ narrowing }: Pick<SearchContext, "narrowing">): {
  readonly sql: string;
  readonly params: ReadonlyArray<string>;
} {
  if (narrowing?.mine !== undefined) {
    return {
      sql: `AND iif(i.source = 'mail',
        lower(i.sender_email) IN (SELECT value FROM json_each(?)), (i.flags_mask & 8) != 0)`,
      params: [JSON.stringify([...narrowing.mine])],
    };
  }
  const address = readComparableAddress(narrowing);
  if (address === undefined) return { sql: "", params: [] };
  return { sql: "AND (i.source != 'mail' OR lower(i.sender_email) = ?)", params: [address] };
}
