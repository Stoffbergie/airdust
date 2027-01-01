import type { SearchResultView, WorkspaceSnapshot } from "@airdust/contracts";

import type { InboxItem, NoteSummaryView } from "../../workspace/workspaceTypes.ts";

type NextEvent = NonNullable<WorkspaceSnapshot["nextUpcomingEvent"]>;

interface RecentThings extends Pick<
  WorkspaceSnapshot,
  "inboxItems" | "channels" | "directMessages" | "notes"
> {
  readonly nextEvent: NextEvent | undefined;
}

const MAX_RECENT = 6;

function eventToResult({ id, accountId, title, note, startAt }: NextEvent): SearchResultView {
  return {
    id,
    kind: "event",
    source: "calendar",
    accountId,
    title,
    note,
    atMs: startAt,
    targetId: id,
  };
}

function inboxItemToResult(item: InboxItem): SearchResultView {
  const { id, source, accountId, initials, tint, avatarUrl, senderEmail } = item;
  const isDraft = item.kind === "agent";
  return {
    id,
    kind: "mail",
    source,
    accountId,
    title: isDraft ? item.sender : item.title,
    note: isDraft ? item.title : item.sender,
    atMs: item.arrivedAt,
    targetId: id,
    ...(initials !== undefined && { initials }),
    ...(tint !== undefined && { tint }),
    ...(avatarUrl !== undefined && { avatarUrl }),
    ...(senderEmail !== undefined && { email: senderEmail }),
  };
}

function noteToResult(note: NoteSummaryView): SearchResultView {
  const { id, title, updatedAt } = note;
  const text = note.locked ? "" : note.snippet;
  return {
    id,
    kind: "note",
    source: "notes",
    accountId: "",
    title,
    note: text,
    atMs: updatedAt,
    targetId: id,
  };
}

function listChats(things: RecentThings): Array<SearchResultView> {
  const { channels, directMessages, inboxItems } = things;
  const inboxMoments = new Map(
    inboxItems.flatMap(({ kind, channelId, arrivedAt }) =>
      kind === "channel" && channelId !== undefined ? [[channelId, arrivedAt] as const] : [],
    ),
  );
  const chats = [
    ...channels.map((chat) => ({ chat, last: chat.lastForUser })),
    ...directMessages.map((chat) => ({ chat, last: chat.lastMessage })),
  ];
  return chats.flatMap(({ chat, last }) => {
    const { id, source, accountId, name: title } = chat;
    const atMs = Math.max(last?.atMs ?? 0, inboxMoments.get(id) ?? 0);
    if (chat.isRepeated || atMs <= 0) return [];
    return [{ id, kind: "chat" as const, source, accountId, title, note: "", atMs, chatId: id }];
  });
}

function sortNewestFirst(results: ReadonlyArray<SearchResultView>): Array<SearchResultView> {
  return results.toSorted((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0));
}

/**
 * What the search field offers before anything is typed: the next event, then the newest draft that
 * waits, mail and note, among the chats that something was written in last. More mail fills it up.
 * One account limits everything but the chats.
 */
export function listRecentResults(
  things: RecentThings,
  accountId: string | undefined,
): Array<SearchResultView> {
  const newest = (results: ReadonlyArray<SearchResultView>) =>
    sortNewestFirst(
      accountId === undefined ? results : results.filter((one) => one.accountId === accountId),
    );
  const listInbox = (kind: InboxItem["kind"]) =>
    newest(things.inboxItems.filter((item) => item.kind === kind).map(inboxItemToResult));
  const events = newest(things.nextEvent === undefined ? [] : [eventToResult(things.nextEvent)]);
  const [firstMail, ...otherMail] = listInbox("mail");
  const mixed = [
    listInbox("agent")[0],
    firstMail,
    newest(things.notes.map(noteToResult))[0],
  ].filter((result) => result !== undefined);
  const others = [...sortNewestFirst(listChats(things)), ...otherMail];
  const filling = others.slice(0, MAX_RECENT - events.length - mixed.length);
  return [...events, ...sortNewestFirst([...mixed, ...filling])];
}
