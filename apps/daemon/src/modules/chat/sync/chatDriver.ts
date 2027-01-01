import type { BusyTimesView, ChatSourceId, MessageToEdit, WrittenText } from "@airdust/contracts";

import type { OwnEmoji } from "../../emoji/store/storedOwnEmoji.ts";
import type { PersonPicture } from "../../people/store/personPictures.ts";
import type { PersonStatus, SeenPerson } from "../../presence/store/peoplePresence.ts";
import type { ParsedChatMessage } from "../messages/chatMessage.ts";
import type { SyncedChatContainer } from "../store/list/chatContainerStore.ts";
import type { ChatMessageTarget } from "../store/messages/chatMessageStore.ts";
import type { SeenUpTo } from "../store/messages/seenUpTo.ts";
import type { MentionGroup } from "../store/people/knownMentionGroups.ts";

/**
 * A conversation as the provider lists it, before any of its messages are downloaded. One listed as
 * before is not stored again, so what `nameFrom` depends on must be in here, in the messages of the
 * conversation, or reported by `findNames`. Otherwise a change of it has to call
 * `chatListings.forgetAll`.
 */
export interface ListedChatConversation {
  readonly container: SyncedChatContainer;
  /** The names of its people and the ids of those without one, when `nameFrom` uses them. */
  readonly people?: ReadonlyArray<ReadonlyArray<string> | undefined> | undefined;
  /** Names a conversation the provider sends no name for, after the people writing in it. */
  readonly nameFrom?: ((readOtherSenderNames: () => ReadonlyArray<string>) => string) | undefined;
  /** Leaves out senders already named by the provider or no longer in the conversation. */
  readonly needsNameOf?: ((senderSubjectId: string) => boolean) | undefined;
  readonly workspaceTeamId?: string | undefined;
  /** Changes whenever there is something new to download. Absent when the provider will not say. */
  readonly activityKey?: string | undefined;
  readonly latestMs: number;
  readonly readUpToMs?: number | undefined;
  /** When the person read up to there, if the provider says. */
  readonly lookedAtMs?: number | undefined;
  /** Where the person's own read mark stands, when `readUpToMs` can move on without them. */
  readonly readMarkMs?: number | undefined;
  /** False when the provider knows that no unread message mentions the person. */
  readonly mayHaveUnreadMention?: boolean | undefined;
  /** True when the conversation is muted in Teams or Slack itself. */
  readonly isMuted?: boolean | undefined;
  /** True when the provider itself notifies the person of every message in it. */
  readonly notifiesAll?: boolean | undefined;
}

/** Every conversation the provider returned. */
export interface ChatListing {
  readonly conversations: ReadonlyArray<ListedChatConversation>;
  /** True when a conversation missing here is one the person has left. */
  readonly isComplete: boolean;
  /** Whether the list was cut short or failed in part, so that a conversation with news can miss. */
  readonly isCut?: boolean | undefined;
  /** Whether the provider will not list a part of the account, however often it is asked. */
  readonly isPartRefused?: boolean | undefined;
  /** Whether what is new can be missing for some, though it is known for others. */
  readonly mayLackNews?: boolean | undefined;
  /** External IDs of recently opened chats to keep visible until the provider lists them. */
  readonly protectedExternalIds?: ReadonlyArray<string> | undefined;
  /**
   * Puts names that come in late into stored messages, and returns whether any changed. Runs once
   * the list is stored, because that says what was read.
   */
  readonly correctMessages?: (() => Promise<boolean>) | undefined;
  /** Says the same as long as nothing happened in any of the conversations. */
  readonly newsKey?: string | undefined;
  /** Looks up people without a name, and returns whether `nameFrom` may now say more. */
  readonly findNames?: (() => Promise<boolean>) | undefined;
}

/** A stretch of time, up to but not including `beforeMs`. */
export interface ChatTimeStretch {
  readonly fromMs: number;
  readonly beforeMs: number;
}

/** Messages from one download, without gaps from `completeFromMs` on. */
export interface ChatMessagePage {
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly completeFromMs: number;
  /**
   * The times nothing was left out of, when the provider says more than `completeFromMs` does: it
   * hides old messages, or the middle of a long thread was not downloaded again.
   */
  readonly checkedTimes?: ReadonlyArray<ChatTimeStretch> | undefined;
  readonly findDeleted: (target: ChatMessageTarget) => ReadonlyArray<string>;
  /** The first message of a thread, when it was deleted and its replies stay. */
  readonly deletedStartId?: string | undefined;
  /** True when changed threads were left for the next download. */
  readonly hasMoreThreads?: boolean | undefined;
  /** True when a call started, changed or ended, which is not a change of a message. */
  readonly hasCallNews?: boolean | undefined;
  /** True when older messages came in that are not here, so nothing before this page is complete. */
  readonly startsOver?: boolean | undefined;
  /** Called once these messages are stored and the deleted ones are removed. */
  readonly onStored?: ((target: ChatMessageTarget) => void) | undefined;
}

/** Names a conversation to the provider. */
export interface ChatConversationRef {
  readonly externalId: string;
  readonly workspaceTeamId?: string | undefined;
}

/** A message's place in the timeline. */
export interface ChatPosition {
  readonly externalId?: string | undefined;
  readonly ms: number;
}

/** The person's own reaction, being added or taken away. */
export interface ChatReactionChange {
  readonly key: string;
  readonly isOn: boolean;
  /** Turns false once the person picks another reaction for a message that takes only one. */
  readonly isWanted?: (() => boolean) | undefined;
  /** Keeps another reaction the person has by now, for a message that takes only one. */
  readonly keepsOthers?: boolean | undefined;
  /** Throws when the change may not go out any more. Asked right before that. */
  readonly beforeAttempt?: (() => void) | undefined;
}

/** What goes with the question whether people are there. */
export interface PresenceQuestion {
  readonly isWanted: () => boolean;
  readonly onSeen: (person: string, seen: SeenPerson) => void;
}

/** When people are busy between two moments. */
export interface BusyTimesQuestion {
  readonly emails: ReadonlyArray<string>;
  readonly fromMs: number;
  readonly toMs: number;
}

/** What the provider says about someone. A role or address it does not give is empty. */
export interface ChatPersonFacts {
  readonly personId: string;
  readonly name: string;
  readonly role: string;
  readonly email: string;
  readonly isBot: boolean;
}

/** What goes with the question who people are. */
export interface PeopleQuestion {
  readonly workspaceTeamId?: string | undefined;
  readonly onFound: (people: ReadonlyArray<ChatPersonFacts>) => void;
}

/** Who is in a conversation, and whether that is everyone. */
export interface ChatMemberIds {
  readonly personIds: ReadonlyArray<string>;
  readonly isComplete: boolean;
}

/** Which part of a file is wanted, and when it no longer is. */
export interface ChatFileRequest {
  readonly range?: string | undefined;
  /** The file itself is a web page, so getting one does not mean the sign-in failed. */
  readonly isWebPage?: boolean | undefined;
  readonly signal: AbortSignal;
}

/** A message in a conversation, with the first one of its thread when it is a reply. */
export interface ChatMessageRef {
  readonly externalId: string;
  readonly rootExternalId?: string | undefined;
}

/** A message of the person as Teams or Slack has it right now. */
export interface OpenedChatMessage {
  readonly text: MessageToEdit;
  /** Gives it a new text. Its files, and what it answers, stay. */
  readonly send: (written: WrittenText) => Promise<ParsedChatMessage | undefined>;
}

/** The name a group is mentioned with, and the message that does. */
export interface ChatGroupQuestion {
  readonly handle: string;
  readonly messageId: string;
  readonly workspaceTeamId?: string | undefined;
}

/** What a provider says about people who are mentioned together. */
export interface ChatGroupFacts {
  readonly handle: string;
  readonly name: string;
  readonly description: string;
  readonly personIds: ReadonlyArray<string>;
}

/** One signed-in Teams tenant or Slack workspace the sync can read. */
export interface ChatDriver {
  readonly source: ChatSourceId;
  readonly accountId: string;
  /** The person's own id with the provider. */
  readonly selfId: string;
  readonly isSelf: (senderSubjectId: string) => boolean;
  readonly listConversations: () => Promise<ChatListing>;
  readonly fetchMessages: (conversation: ChatConversationRef) => Promise<ChatMessagePage>;
  readonly fetchOlderMessages: (
    conversation: ChatConversationRef,
    before: ChatPosition,
  ) => Promise<ChatMessagePage>;
  /**
   * Fetches every reply under a message, and those of `reachesMs` again when it leaves out ones
   * that are stored. Absent when replies come with the conversation itself.
   */
  readonly fetchThread?: (
    conversation: ChatConversationRef,
    rootExternalId: string,
    reachesMs?: number,
  ) => Promise<ChatMessagePage>;
  /** Fetches a thread from its first message, however old. Absent when `fetchThread` does that. */
  readonly fetchOldThread?: (
    conversation: ChatConversationRef,
    rootExternalId: string,
  ) => Promise<ChatMessagePage>;
  /** Asks whether these people are there, and passes on each answer, also when a later one fails. */
  readonly fetchPresence: (
    people: ReadonlyArray<string>,
    question: PresenceQuestion,
  ) => Promise<void>;
  /** Reads what someone wrote about themselves, unless it comes with whether they are there. */
  readonly fetchStatus?:
    | ((personId: string, workspaceTeamId?: string) => Promise<PersonStatus>)
    | undefined;
  /** Asks when people are busy, by their addresses. Absent when it knows no calendars. */
  readonly fetchBusyTimes?:
    | ((query: BusyTimesQuestion) => Promise<ReadonlyArray<BusyTimesView>>)
    | undefined;
  readonly fetchMemberIds: (conversation: ChatConversationRef) => Promise<ChatMemberIds>;
  /** Reads how far the others have read, or nothing where that is not told. */
  readonly fetchSeen?:
    | ((conversation: ChatConversationRef) => Promise<ReadonlyArray<SeenUpTo> | undefined>)
    | undefined;
  /**
   * Reads who these people are, and passes on each answer, also when a later one fails. Leaves out
   * those the provider does not know.
   */
  readonly fetchPeople: (
    personIds: ReadonlyArray<string>,
    question: PeopleQuestion,
  ) => Promise<void>;
  /** Finds a group that a message mentions. Absent when the provider has none. */
  readonly fetchMentionedGroup?: (
    question: ChatGroupQuestion,
  ) => Promise<ChatGroupFacts | undefined>;
  /** Lists the groups of a workspace a message can name. Absent when the provider has none. */
  readonly fetchMentionGroups?: (
    workspaceTeamId: string | undefined,
  ) => Promise<ReadonlyArray<MentionGroup>>;
  /** Reads someone's small picture, or nothing when they have none. */
  readonly fetchPicture: (
    person: string,
    workspaceTeamId?: string,
  ) => Promise<PersonPicture | undefined>;
  /**
   * Asks for a file or picture in a message, with the sign-in only where the provider itself keeps
   * it. Refuses any other address. A part past the end of the file comes back as HTTP 416.
   */
  readonly fetchFile: (url: string, request: ChatFileRequest) => Promise<Response>;
  /**
   * Improves messages stored by older versions, a few at a time. Runs once a sync is done and
   * shown, so what it brought does not wait. Returns whether any changed.
   */
  readonly improveOlderMessages?: () => Promise<boolean>;
  /** Lists the emoji people of the workspace made. Absent when the provider does not tell. */
  readonly fetchOwnEmoji?: () => Promise<ReadonlyArray<OwnEmoji>>;
  /** Reads the picture of an emoji people made. Absent when anyone can read it at its address. */
  readonly fetchOwnEmojiPicture?: (
    pictureUrl: string,
    signal?: AbortSignal,
  ) => Promise<PersonPicture | undefined>;
  /** The page where people add emoji to the workspace. */
  readonly addEmojiUrl?: string | undefined;
  /** Opens an existing 1:1 or group chat with these people, or creates one. */
  readonly openConversation?: (
    personIds: ReadonlyArray<string>,
    workspaceTeamId?: string,
    beforeAttempt?: () => void,
  ) => Promise<{
    readonly externalId: string;
    readonly workspaceTeamId?: string | undefined;
  }>;
  /**
   * Tells the provider how far the person has read. Refuses while that is not possible, and is then
   * asked again the next time the conversation is read.
   */
  readonly markRead: (conversation: ChatConversationRef, upTo: ChatPosition) => Promise<void>;
  /** Tells how far they read in one thread. Absent when the provider does not keep that apart. */
  readonly markThreadRead?: (
    conversation: ChatConversationRef,
    rootExternalId: string,
    upTo: ChatPosition,
  ) => Promise<void>;
  /** The provider's own name for an emoji, or nothing when it has none. */
  readonly reactionKeyOf: (emoji: string) => string | undefined;
  /** True when a new reaction of the person takes the place of the one they had. */
  readonly takesOneReaction?: boolean | undefined;
  readonly setReaction: (
    conversation: ChatConversationRef,
    messageExternalId: string,
    reaction: ChatReactionChange,
  ) => Promise<void>;
  /** Reads a message of the person to edit it, unless that would lose a part of what it says. */
  readonly openForEditing: (
    conversation: ChatConversationRef,
    message: ChatMessageRef,
    beforeAttempt: () => void,
  ) => Promise<OpenedChatMessage>;
  /** Deletes a message of the person for everybody. */
  readonly deleteMessage: (
    conversation: ChatConversationRef,
    messageExternalId: string,
    beforeAttempt: () => void,
  ) => Promise<void>;
}
