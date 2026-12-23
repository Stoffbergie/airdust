import { readTeamName } from "@airdust/shared/chatPlace";

import type { ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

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

/**
 * Lists direct messages and the channels that mentioned the user, newest first. Other channels are
 * found with search. The account is only told for chats that would otherwise look the same.
 */
export function listChatRows(
  channels: ReadonlyArray<ChatChannel>,
  directMessages: ReadonlyArray<DirectMessageThread>,
): ReadonlyArray<ChatRow> {
  const rows = directMessages.map((chat) =>
    toRow(chat, chat.lastMessage, { place: "", unread: chat.unread }),
  );
  for (const channel of channels) {
    if (channel.lastForUser === undefined) continue;
    const place = readTeamName(channel.source, channel.workspaceName);
    rows.push(toRow(channel, channel.lastForUser, { place, unread: channel.unreadMentions }));
  }
  const labels = rows.map((row) => `${row.chat.name}\n${row.place}`);
  const sharedLabels = new Set(labels.filter((label, index) => labels.indexOf(label) !== index));
  return rows
    .map((row, index) =>
      sharedLabels.has(labels[index] ?? "") ? { ...row, place: row.chat.workspaceName } : row,
    )
    .sort((a, b) => b.lastMs - a.lastMs || a.id.localeCompare(b.id));
}
