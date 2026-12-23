import type { ChatChannel, DirectMessageThread } from "./workspaceTypes.ts";

/** What is needed to draw the person or the people a conversation is with. */
export type ChatFace = Pick<
  DirectMessageThread,
  "initials" | "tint" | "avatarUrl" | "presence" | "groupAvatars"
> &
  Partial<Pick<DirectMessageThread, "isGroup">>;

/** Who or what a conversation is with, and the app and workspace it is in. */
export interface ChatHeading {
  readonly name: string;
  readonly source: "teams" | "slack";
  readonly workspaceName: string;
  /** Absent for a channel. */
  readonly face?: ChatFace | undefined;
}

/** The heading of a conversation in the chat list. Absent when it is not there. */
export function findChatHeading(
  chats: {
    readonly channels: ReadonlyArray<ChatChannel>;
    readonly directMessages: ReadonlyArray<DirectMessageThread>;
  },
  channelId: string,
): ChatHeading | undefined {
  const directMessage = chats.directMessages.find((dm) => dm.id === channelId);
  const chat = directMessage ?? chats.channels.find((channel) => channel.id === channelId);
  return chat === undefined ? undefined : { ...chat, face: directMessage };
}
