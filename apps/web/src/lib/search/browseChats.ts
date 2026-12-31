import type { ChannelLatestView, SearchResultView } from "@airdust/contracts";

import { matchesWordStarts } from "../chatSearch.ts";
import type { AccountSummary, ChatChannel, DirectMessageThread } from "../workspaceTypes.ts";
import type { SearchResultRow, SearchRow, SearchRowGroup } from "./searchRows.ts";

type Chat = ChatChannel | DirectMessageThread;

export type ChatKind = "channels" | "groups" | "people";

export const CHAT_KIND_LABELS: Record<ChatKind, string> = {
  channels: "Channels",
  groups: "Group chats",
  people: "People",
};

const CHAT_KINDS = ["channels", "groups", "people"] as const;
const PLACE_SEPARATOR = " · ";

/** Where the chats to browse come from. */
export interface BrowsedChats {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly accounts: ReadonlyArray<AccountSummary>;
}

/** What is on screen of the chats of one kind. */
export interface BrowsedList {
  readonly kind: ChatKind;
  /** Nothing for every account. */
  readonly accountId: string | undefined;
  readonly text: string;
}

function listChatsOfKind(chats: BrowsedChats, kind: ChatKind): ReadonlyArray<Chat> {
  if (kind === "channels") return chats.channels;
  return chats.directMessages.filter(({ isGroup }) => isGroup === (kind === "groups"));
}

/**
 * The chats of a kind that have every typed word in their name or team. One that Slack has in
 * several accounts is there once, unless its account was chosen.
 */
function findChats(chats: BrowsedChats, { kind, accountId, text }: BrowsedList) {
  return listChatsOfKind(chats, kind).filter((chat) => {
    const isInView = accountId === undefined ? !chat.isRepeated : chat.accountId === accountId;
    return isInView && matchesWordStarts(`${chat.name} ${chat.workspaceName}`, text);
  });
}

/** The accounts that have chats of a kind, in the order of the sidebar. */
export function listAccountsWith(
  chats: BrowsedChats,
  kind: ChatKind,
): ReadonlyArray<AccountSummary> {
  const ids = new Set(listChatsOfKind(chats, kind).map(({ accountId }) => accountId));
  return chats.accounts.filter(({ id }) => ids.has(id));
}

/** The key of the line that opens a kind. */
export function toBrowseKey(kind: ChatKind | undefined): string | undefined {
  return kind === undefined ? undefined : `browse:${kind}`;
}

/** The lines that open every channel, group chat or person. */
export function listBrowseRows(chats: BrowsedChats): Array<SearchRow> {
  return CHAT_KINDS.flatMap((chatKind) => {
    const { length: count } = findChats(chats, { kind: chatKind, accountId: undefined, text: "" });
    if (count === 0) return [];
    return [{ kind: "browse" as const, key: `browse:${String(chatKind)}`, chatKind, count }];
  });
}

function toRow(chat: Chat, latest: ChannelLatestView | undefined): SearchResultRow {
  const { id, source, accountId, name: title } = chat;
  const known = "lastMessage" in chat ? chat.lastMessage : chat.lastForUser;
  const { atMs = 0, preview: note = "" } = latest ?? known ?? {};
  const result: SearchResultView = {
    id,
    kind: "chat",
    source,
    accountId,
    title,
    note,
    chatId: id,
    ...(atMs > 0 && { atMs }),
  };
  return { kind: "result", key: `chat:${id}`, result };
}

/** The team a channel is in, without the organisation before it when only one account is shown. */
function nameTeam({ workspaceName }: Chat, isOneAccount: boolean): string {
  const start = workspaceName.indexOf(PLACE_SEPARATOR);
  if (!isOneAccount || start < 0) return workspaceName;
  return workspaceName.slice(start + PLACE_SEPARATOR.length);
}

/** Channels by team and name, group chats and people by when something was last written. */
export function buildBrowsedGroups(
  chats: BrowsedChats,
  list: BrowsedList,
  latest: ReadonlyMap<string, ChannelLatestView>,
): Array<SearchRowGroup> {
  const found = findChats(chats, list);
  if (found.length === 0) return [];
  if (list.kind !== "channels") {
    const rows = found
      .map((chat) => toRow(chat, undefined))
      .toSorted((a, b) => (b.result.atMs ?? 0) - (a.result.atMs ?? 0));
    return [{ heading: "Latest first", rows }];
  }
  const byName = found.toSorted((a, b) => a.name.localeCompare(b.name));
  const teams = Map.groupBy(byName, (chat) => nameTeam(chat, list.accountId !== undefined));
  return Array.from(teams, ([heading, inTeam]) => ({
    heading,
    rows: inTeam.map((chat) => toRow(chat, latest.get(chat.id))),
  })).toSorted((a, b) => a.heading.localeCompare(b.heading));
}
