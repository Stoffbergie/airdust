import { readTeamName } from "@airdust/shared/chatPlace";

import type { AccountSummary, ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

/** One line of the chat list. */
export interface ChatRow {
  readonly id: string;
  readonly chat: ChatChannel | DirectMessageThread;
  /** Team of a channel, or the account of a chat that would look the same as another. */
  readonly place: string;
  readonly lastMs: number;
  readonly time: string;
  readonly preview: string;
  readonly unread: number;
}

function toRow(
  chat: ChatRow["chat"],
  last: DirectMessageThread["lastMessage"],
  shown: Pick<ChatRow, "place" | "unread">,
): ChatRow {
  const { atMs, time, preview } = last;
  return { id: chat.id, chat, lastMs: atMs, time, preview, ...shown };
}

/** Shows another place for the rows that would look the same. */
function tellApart(
  rows: ReadonlyArray<ChatRow>,
  readPlace: (chat: ChatRow["chat"]) => string,
): ReadonlyArray<ChatRow> {
  const labelOf = (row: ChatRow) => `${row.chat.name}\n${row.place}`;
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const label of rows.map(labelOf)) (seen.has(label) ? shared : seen).add(label);
  return rows.map((row) =>
    shared.has(labelOf(row)) ? { ...row, place: readPlace(row.chat) } : row,
  );
}

/**
 * Lists direct messages and the channels that mentioned the user, newest first. Other channels are
 * found with search. The account is only told for chats that would otherwise look the same.
 */
export function listChatRows(
  channels: ReadonlyArray<ChatChannel>,
  directMessages: ReadonlyArray<DirectMessageThread>,
  accounts: ReadonlyArray<AccountSummary>,
): ReadonlyArray<ChatRow> {
  const rows = directMessages
    .filter((chat) => !chat.isRepeated)
    .map((chat) => toRow(chat, chat.lastMessage, { place: "", unread: chat.unread }));
  for (const channel of channels) {
    if (channel.isRepeated || channel.lastForUser === undefined) continue;
    const place = readTeamName(channel.source, channel.workspaceName);
    rows.push(toRow(channel, channel.lastForUser, { place, unread: channel.unreadMentions }));
  }
  const addresses = new Map(accounts.map((account) => [String(account.id), account.address]));
  const readAccountPlace = (chat: ChatRow["chat"]) =>
    `${addresses.get(chat.accountId) ?? ""} · ${readTeamName(chat.source, chat.workspaceName)}`;
  const byWorkspace = tellApart(rows, (chat) => chat.workspaceName);
  return tellApart(byWorkspace, readAccountPlace).toSorted(
    (a, b) => b.lastMs - a.lastMs || a.id.localeCompare(b.id),
  );
}

/** What someone can type to find a chat in the list. */
export function chatRowLabel(row: ChatRow): string {
  return `${row.chat.name} ${row.place}`;
}
