import type { ChannelLatestView, ChatPeopleView } from "@airdust/contracts";

import type {
  ChatChannel,
  DirectMessageThread,
  InboxItem,
} from "../../../workspace/workspaceTypes.ts";
import { isArchivedAway } from "../../inbox/inboxItems.ts";
import { formatResultTime, type SearchClock } from "../../search/resultTime.ts";
import { foldWords, matchesFoldedWords } from "./chatSearch.ts";

const FOUND_BY_NAME = "By name";
const FOUND_BY_PERSON = "By who is in it";
const FOUND_ARCHIVED = "Archived";

const NO_PEOPLE: ReadonlyArray<number> = [];

/** A chat with what it is found by, ready to compare with every letter that is typed. */
interface FindableChat {
  readonly item: InboxItem;
  readonly nameWords: ReadonlyArray<string>;
  readonly people: ReadonlyArray<number>;
}

/** Everything that can be found, made once for a whole search. */
export interface FindableChats {
  readonly chats: ReadonlyArray<FindableChat>;
  readonly people: ReadonlyArray<{ readonly name: string; readonly words: ReadonlyArray<string> }>;
}

interface ChatSources {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  /** The rows of the list and of the archived chats, which most chats have. */
  readonly items: ReadonlyArray<InboxItem>;
  readonly latest: ReadonlyArray<ChannelLatestView>;
  readonly people: ChatPeopleView;
  readonly clock: SearchClock;
}

/** The id of the row that a chat has in the list, or would have. */
export function toChatRowId(chatId: string): string {
  return `chat-inbox:${chatId}`;
}

/** A row for a chat that the list leaves out, such as a channel where nothing came in for them. */
function makeRow(
  chat: ChatChannel | DirectMessageThread,
  latest: { readonly atMs: number; readonly preview: string } | undefined,
  clock: SearchClock,
): InboxItem {
  const isDirectMessage = "lastMessage" in chat;
  const atMs = latest?.atMs ?? 0;
  const shownAt = atMs > 0 ? { atMs } : {};
  const result = { id: chat.id, kind: "chat", title: chat.name, note: "", ...shownAt } as const;
  const title = isDirectMessage ? chat.name : `#${chat.name}`;
  return {
    id: toChatRowId(chat.id),
    kind: "channel",
    source: chat.source,
    accountId: chat.accountId,
    account: chat.workspaceName,
    group: FOUND_BY_NAME,
    sender: title,
    title,
    snippet: latest?.preview ?? "",
    time: formatResultTime({ ...result, accountId: chat.accountId, source: chat.source }, clock),
    arrivedAt: atMs,
    initials: isDirectMessage ? chat.initials : "#",
    tint: isDirectMessage ? chat.tint : undefined,
    avatarUrl: isDirectMessage ? chat.avatarUrl : undefined,
    channelId: chat.id,
    unread: false,
    flagged: false,
    triageState: "settled",
    rev: 0,
  };
}

/** Prepares every chat, newest first. */
export function prepareChats(sources: ChatSources): FindableChats {
  const { channels, directMessages, items, latest, people, clock } = sources;
  const rowByChat = new Map(
    items.flatMap((item) =>
      item.kind === "channel" && item.channelId !== undefined ? [[item.channelId, item]] : [],
    ),
  );
  const latestByChannel = new Map(latest.map((one) => [one.chatId, one]));
  const chats = [...channels, ...directMessages]
    .filter((chat) => !chat.isRepeated)
    .map((chat) => {
      const newest = "lastMessage" in chat ? chat.lastMessage : latestByChannel.get(chat.id);
      return {
        item: rowByChat.get(chat.id) ?? makeRow(chat, newest, clock),
        nameWords: foldWords(chat.name),
        people: people.chats[chat.id] ?? NO_PEOPLE,
      };
    })
    .toSorted((a, b) => b.item.arrivedAt - a.item.arrivedAt);
  return { chats, people: people.names.map((name) => ({ name, words: foldWords(name) })) };
}

/**
 * The chats with this in their name, and below them the ones with somebody of that name in it. What
 * is archived comes after both.
 */
export function findChats(
  { chats, people }: FindableChats,
  { text, app }: { readonly text: string; readonly app: string | undefined },
): ReadonlyArray<InboxItem> {
  const typed = foldWords(text);
  if (typed.length === 0) return [];
  const foundPeople = new Map(
    people.flatMap(({ name, words }, place) =>
      matchesFoldedWords(words, typed) ? [[place, name]] : [],
    ),
  );
  const byName: Array<InboxItem> = [];
  const byPerson: Array<InboxItem> = [];
  const archived: Array<InboxItem> = [];
  for (const { item, nameWords, people: places } of chats) {
    if (app !== undefined && item.source !== app) continue;
    const isArchived = isArchivedAway(item);
    if (matchesFoldedWords(nameWords, typed)) {
      if (isArchived) archived.push({ ...item, group: FOUND_ARCHIVED });
      else byName.push({ ...item, group: FOUND_BY_NAME });
      continue;
    }
    const place = foundPeople.size === 0 ? undefined : places.find((one) => foundPeople.has(one));
    if (place === undefined) continue;
    const { draftText: _, answeredArrivedAt: __, ...row } = item;
    const snippet = `with ${foundPeople.get(place) ?? ""}`;
    const found = { ...row, sender: item.title, snippet, isFoundByPerson: true };
    if (isArchived) archived.push({ ...found, group: FOUND_ARCHIVED });
    else byPerson.push({ ...found, group: FOUND_BY_PERSON });
  }
  return [...byName, ...byPerson, ...archived];
}
