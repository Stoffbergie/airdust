import type { SearchContext } from "./SearchEngine.ts";
import type { SearchTerm } from "./searchText.ts";
import type { TimeRange } from "./searchTimeWords.ts";

/** Who a search is about. An address is in small letters. */
export interface SearchedPeople {
  /** The name that was given, to look for among those who only got mail, or empty. */
  readonly name: string;
  readonly addresses: ReadonlyArray<string>;
  /** What they are called, in small letters, for guests of whom only the name is known. */
  readonly names: ReadonlyArray<string>;
  readonly chatIds: ReadonlyArray<string>;
  /** For each chat account they write in, its id and how its messages say that it was them. */
  readonly authors: ReadonlyArray<readonly [accountId: string, personKey: string]>;
}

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
  /** The chats it can be in, or nothing for anywhere. */
  readonly chatIds?: ReadonlyArray<string> | undefined;
  /** The people it has to be from, to or with. */
  readonly people?: SearchedPeople | undefined;
  /** Whether it has to have a link, which starts with a word that is searched for as well. */
  readonly hasLink?: boolean | undefined;
  /** Whether it has to have a file, of that type if one is given. */
  readonly hasFile?: boolean | undefined;
  /** How the name of a file has to end, or start to end: `doc` also stands for `docx`. */
  readonly fileType?: string | undefined;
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

/** SQL that comes after another condition on an item `i`, with its parameters. */
interface ItemLimit {
  readonly sql: string;
  readonly params: ReadonlyArray<string>;
}

const NO_LIMIT: ItemLimit = { sql: "", params: [] };

function joinLimits(limits: ReadonlyArray<ItemLimit>): ItemLimit {
  return {
    sql: limits.map(({ sql }) => sql).join(" "),
    params: limits.flatMap(({ params }) => params),
  };
}

/** Leaves out messages that were written here and did not go out. */
export const IS_NOT_UNSENT_SQL = `NOT EXISTS (
  SELECT 1 FROM outbox WHERE outbox.op_id = i.id AND outbox.state != 'confirmed')`;

/** Leaves out what somebody else wrote, and mail from another address than the one asked for. */
function limitToWriter(narrowing: SearchNarrowing | undefined): ItemLimit {
  if (narrowing?.mine !== undefined) {
    return {
      sql: `AND iif(i.source = 'mail',
        lower(i.sender_email) IN (SELECT value FROM json_each(?)),
        (i.flags_mask & 8) != 0)`,
      params: [JSON.stringify([...narrowing.mine])],
    };
  }
  const address = readComparableAddress(narrowing);
  if (address === undefined) return NO_LIMIT;
  return { sql: "AND (i.source != 'mail' OR lower(i.sender_email) = ?)", params: [address] };
}

/**
 * Leaves out what is not in a direct chat with some people or written by them. Mail is left out as
 * well, because only Apple Mail knows who it went to.
 */
function limitToPeople(people: SearchedPeople | undefined): ItemLimit {
  if (people === undefined) return NO_LIMIT;
  return {
    sql: `AND i.source != 'mail' AND (i.container_id IN (SELECT value FROM json_each(?))
      OR EXISTS (SELECT 1 FROM json_each(?) author
        WHERE i.account_id = author.value ->> 0
          AND substr('/' || lower(i.sender_subject_id), -length(author.value ->> 1) - 1)
            = '/' || (author.value ->> 1)))`,
    params: [JSON.stringify(people.chatIds), JSON.stringify(people.authors)],
  };
}

/** Leaves out what is not in some chats. */
function limitToChats(chatIds: ReadonlyArray<string> | undefined): ItemLimit {
  if (chatIds === undefined) return NO_LIMIT;
  return {
    sql: "AND i.container_id IN (SELECT value FROM json_each(?))",
    params: [JSON.stringify(chatIds)],
  };
}

/**
 * Leaves out messages that name HTTP without a link to anything, as in `HTTP 500`. Of a mail only
 * the beginning is known here, so a link can still be further on.
 */
function limitToLinks(hasLink: boolean | undefined): ItemLimit {
  if (hasLink !== true) return NO_LIMIT;
  return {
    sql: `AND (i.source = 'mail' OR i.snippet NOT LIKE '%http%' OR i.snippet LIKE '%http://%'
      OR i.snippet LIKE '%https://%')`,
    params: [],
  };
}

/** Leaves out what has no file, or none of the type asked for. A picture in the text is none. */
export function limitToFiles({
  hasFile,
  fileType,
}: Pick<SearchNarrowing, "hasFile" | "fileType">): ItemLimit {
  if (hasFile !== true) return NO_LIMIT;
  return {
    sql: `AND EXISTS (SELECT 1 FROM attachments a WHERE a.item_id = i.id
      AND NOT (a.is_inline = 1 AND a.mime_type LIKE 'image/%')
      ${fileType === undefined ? "" : "AND a.filename LIKE '%.' || ? || '%'"})`,
    params: fileType === undefined ? [] : [fileType],
  };
}

/** Leaves out files that are not from these people. Whom a mail went to is not known here. */
export function limitFiles(ctx: Pick<SearchContext, "narrowing">): ItemLimit {
  const { people, mine, chatIds, fileType } = ctx.narrowing ?? {};
  const type: ItemLimit =
    fileType === undefined
      ? NO_LIMIT
      : { sql: "AND a.filename LIKE '%.' || ? || '%'", params: [fileType] };
  const items = limitItems(ctx);
  if ((mine ?? chatIds) !== undefined || people === undefined) return joinLimits([items, type]);
  const inMail = {
    sql: `AND ((i.source = 'mail' AND lower(i.sender_email) IN (SELECT value FROM json_each(?)))
      OR (TRUE ${items.sql}))`,
    params: [JSON.stringify(people.addresses), ...items.params],
  };
  return joinLimits([inMail, type]);
}

/** Leaves out what is from another writer, with other people or in another chat than asked for. */
export function limitItems({ narrowing }: Pick<SearchContext, "narrowing">): ItemLimit {
  return joinLimits([
    limitToWriter(narrowing),
    limitToPeople(narrowing?.people),
    limitToChats(narrowing?.chatIds),
    limitToLinks(narrowing?.hasLink),
    narrowing === undefined ? NO_LIMIT : limitToFiles(narrowing),
  ]);
}
