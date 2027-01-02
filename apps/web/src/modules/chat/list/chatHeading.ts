import type { ChatSourceId } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";
import { readTeamName } from "@airdust/shared/chat/chatPlace";

import type {
  ChatChannel,
  DirectMessageThread,
  InboxItem,
} from "../../../workspace/workspaceTypes.ts";

/** What is needed to draw the person or the people a conversation is with. */
export type ChatFace = Pick<
  DirectMessageThread,
  "initials" | "tint" | "avatarUrl" | "presence" | "presenceSinceMs" | "groupAvatars" | "isGroup"
>;

/** Who or what a conversation is with, and the app and workspace it is in. */
export interface ChatHeading {
  readonly accountId: string;
  readonly name: string;
  readonly source: ChatSourceId;
  readonly workspaceName: string;
  readonly isDirectMessage: boolean;
  /** The person or group. Absent for a channel, and for a conversation not in the chat list. */
  readonly face?: ChatFace | undefined;
  /** The other person of a one-to-one chat in the chat list. */
  readonly personId?: string | undefined;
  /** True when the person is not in the address book of the app. */
  readonly isUnsavedPerson?: boolean | undefined;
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
  return (
    chat && {
      ...chat,
      isDirectMessage: directMessage !== undefined,
      face: directMessage,
      personId: directMessage?.isGroup === false ? directMessage.email : undefined,
    }
  );
}

/** For a conversation that is not in the chat list. Only the name of a channel starts with a `#`. */
export function describeUnlistedChat(item: InboxItem): ChatHeading {
  const isChannel = item.title.startsWith("#");
  return {
    accountId: item.accountId,
    name: isChannel ? item.title.slice(1) : item.title,
    source: isChatSource(item.source) ? item.source : "teams",
    workspaceName: item.account,
    isDirectMessage: !isChannel,
  };
}

/**
 * What a mention of a conversation itself, or of everyone in it, says. Teams names the channel or
 * its team.
 */
export function listOwnNames(
  heading: Pick<ChatHeading, "source" | "name" | "workspaceName" | "isDirectMessage">,
): ReadonlyArray<string> {
  const { source, name, workspaceName } = heading;
  if (source === "slack") return ["here", "channel", "everyone", `#${name}`];
  if (heading.isDirectMessage) return ["Everyone"];
  return ["Everyone", name, readTeamName(source, workspaceName)];
}
