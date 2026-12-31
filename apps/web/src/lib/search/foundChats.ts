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

/** The kind of chat a line is from. A line under its chat is of the same kind. */
function kindOf(row: SearchRow, chats: BrowsedChats): ChatKind {
  if (row.kind !== "result") return "people";
  const { chatId, isInChannel } = row.result;
  if (isInChannel === true || chats.channels.some(({ id }) => id === chatId)) return "channels";
  const direct = chats.directMessages.find(({ id }) => id === chatId);
  return direct?.isGroup === true ? "groups" : "people";
}

function countChats(rows: ReadonlyArray<SearchRow>): number {
  return rows.filter((row) => row.kind === "result" && row.underChat === undefined).length;
}

function findMore(
  chats: BrowsedChats,
  search: { readonly kind: ChatKind; readonly query: string; readonly listed: number },
): BrowseRow | undefined {
  const { kind, query, listed } = search;
  const { length: count } = findChatsOfKind(chats, { kind, accountId: undefined, text: query });
  if (count <= listed) return undefined;
  return { kind: "browse", key: toBrowseKey(kind), chatKind: kind, count, query };
}

/** What was found in chats of one kind, with chats that have the typed text in their name or team. */
function groupKind(
  chats: BrowsedChats,
  search: { readonly kind: "channels" | "groups"; readonly query: string },
  found: ReadonlyArray<SearchRow>,
): SearchRowGroup {
  const { kind, query } = search;
  const keys = new Set(found.map(({ key }) => key));
  const byName = findChatsOfKind(chats, { kind, accountId: undefined, text: query })
    .map((chat) => toChatRow(chat, undefined))
    .filter(({ key }) => !keys.has(key))
    .toSorted((a, b) => (b.result.atMs ?? 0) - (a.result.atMs ?? 0))
    .slice(0, Math.max(0, MAX_BY_NAME - countChats(found)))
    .map((row) => ({ ...row, result: { ...row.result, note: "" } }));
  const rows = [...found, ...byName];
  const more = findMore(chats, { kind, query, listed: countChats(rows) });
  return { heading: CHAT_KIND_LABELS[kind], rows, more };
}

/**
 * Puts channels and group chats under headings of their own, with some that only the name finds,
 * and lets a heading open all of them when there are more.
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
  const withPeople = groups.map((group) =>
    group.heading === CHAT_KIND_LABELS.people
      ? { ...group, more: findMore(chats, { kind: "people", query, listed: group.rows.length }) }
      : group,
  );
  if (chatGroup === undefined) return [...withPeople, ...split];
  return withPeople.flatMap((group) => (group.heading === "Chats" ? split : [group]));
}
