import type { SearchAnswerView } from "@airdust/contracts";

import {
  type BrowsedChats,
  CHAT_KIND_LABELS,
  type ChatKind,
  findChatsOfKind,
  toBrowseKey,
  toChatRow,
} from "./browseChats.ts";
import type { BrowseRow, SearchRow, SearchRowGroup } from "./searchRows.ts";

const MAX_BY_NAME = 3;
const WORD_RE = /[\p{L}\p{N}]/u;

/** The kind of chat a line is from. A line under its chat is of the same kind. */
function kindOf(row: SearchRow, chats: BrowsedChats): ChatKind {
  if (row.kind !== "result") return "people";
  const { chatId, isInChannel } = row.result;
  if (isInChannel === true || chats.channels.some(({ id }) => id === chatId)) return "channels";
  const direct = chats.directMessages.find(({ id }) => id === chatId);
  return direct?.isGroup === true ? "groups" : "people";
}

/**
 * Reads the words that can be in a name, without what says when, from whom or of which kind. Words
 * in quotes have to be found exactly as they are, which the search itself does.
 */
export function readNameWords({ query, words }: SearchAnswerView): string {
  return query.includes('"') ? "" : words.join(" ");
}

/** Chats that have the words in their name or team, apart from the ones that are listed. */
function findByName(
  chats: BrowsedChats,
  search: { readonly kind: ChatKind; readonly query: string },
  listed: ReadonlyArray<SearchRow>,
) {
  const { kind, query } = search;
  if (!WORD_RE.test(query)) return { count: 0, unlisted: [] };
  const named = findChatsOfKind(chats, { kind, accountId: undefined, text: query });
  const listedIds = new Set(
    listed.map((row) => (row.kind === "result" ? row.result.chatId : undefined)),
  );
  return { count: named.length, unlisted: named.filter(({ id }) => !listedIds.has(id)) };
}

function toMore(kind: ChatKind, query: string, count: number): BrowseRow {
  return { kind: "browse", key: toBrowseKey(kind), chatKind: kind, count, query };
}

/** What was found in chats of one kind, with some more that only their name or team finds. */
function groupKind(
  chats: BrowsedChats,
  search: { readonly kind: "channels" | "groups"; readonly query: string },
  found: ReadonlyArray<SearchRow>,
): SearchRowGroup {
  const { kind, query } = search;
  const { count, unlisted } = findByName(chats, search, found);
  const byName = unlisted
    .map((chat) => toChatRow(chat, undefined))
    .toSorted((a, b) => (b.result.atMs ?? 0) - (a.result.atMs ?? 0))
    .slice(0, MAX_BY_NAME)
    .map((row) => ({ ...row, result: { ...row.result, note: "" } }));
  const hasMore = unlisted.length > byName.length;
  return {
    heading: CHAT_KIND_LABELS[kind],
    rows: [...found, ...byName],
    more: hasMore ? toMore(kind, query, count) : undefined,
  };
}

/** Lets the people open everyone a name finds, when those are not all listed. */
function letPeopleOpen(group: SearchRowGroup, chats: BrowsedChats, query: string): SearchRowGroup {
  const { count, unlisted } = findByName(chats, { kind: "people", query }, group.rows);
  return unlisted.length === 0 ? group : { ...group, more: toMore("people", query, count) };
}

/**
 * Puts channels and group chats under headings of their own, with some that only the name finds,
 * and lets a heading open everything the name finds when there is more.
 */
export function splitChats(
  groups: ReadonlyArray<SearchRowGroup>,
  chats: BrowsedChats,
  query: string,
): Array<SearchRowGroup> {
  const chatGroup = groups.find(({ heading }) => heading === "Chats");
  const byKind = Map.groupBy(chatGroup?.rows ?? [], (row) => kindOf(row, chats));
  for (const kind of ["channels", "groups"] as const) if (!byKind.has(kind)) byKind.set(kind, []);
  const split = Array.from(byKind, ([kind, rows]) =>
    kind === "people" ? { heading: "Chats", rows } : groupKind(chats, { kind, query }, rows),
  ).filter(({ rows }) => rows.length > 0);
  const others = groups.map((group) =>
    group.heading === CHAT_KIND_LABELS.people ? letPeopleOpen(group, chats, query) : group,
  );
  if (chatGroup === undefined) return [...others, ...split];
  return others.flatMap((group) => (group === chatGroup ? split : [group]));
}
