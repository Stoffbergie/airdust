import * as Schema from "effect/Schema";

import { ChatSourceId } from "./accounts.ts";
import { ChatButtonView, ChatLinkView } from "./chatMessageParts.ts";
import { AvatarTint, AttachmentView, ChatPresence } from "./inbox.ts";
import { WrittenText } from "./written.ts";

/** Why a message written here did not reach anybody: it waits for a connection, or it needs help. */
const UnsentState = Schema.Literals(["not_sent", "waiting"]);
export type UnsentState = typeof UnsentState.Type;

/** The message a conversation is listed by. */
const ChatActivityView = Schema.Struct({
  atMs: Schema.Number,
  time: Schema.String,
  /** Starts with who wrote it, unless that is the other person in a one-to-one chat. */
  preview: Schema.String,
});
/** Chat channel rendered in Sidebar and Chat List (Teams or Slack). */
export const ChatChannelView = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  source: ChatSourceId,
  workspaceName: Schema.String,
  name: Schema.String,
  topic: Schema.String,
  unread: Schema.Number,
  /** Unread messages that mention the user, also in a thread, or that came into the inbox. */
  unreadForUser: Schema.Number,
  /** Newest message that mentions the user, or one they wrote here that was not delivered. */
  lastForUser: Schema.optional(ChatActivityView),
  /** Timestamp of the user's newest confirmed message in this channel, for recent share ranking. */
  lastOwnAtMs: Schema.optional(Schema.Number),
  /** Set while a message written here was not delivered, or waits for a connection. */
  unsent: Schema.optional(UnsentState),
  /** True for a copy that lists leave out because the chat shows under another account. */
  isRepeated: Schema.Boolean,
  memberCount: Schema.Number,
});
export type ChatChannelView = typeof ChatChannelView.Type;

/** Direct message thread summary in Chat List. */
export const DirectMessageView = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  source: ChatSourceId,
  workspaceName: Schema.String,
  name: Schema.String,
  isGroup: Schema.Boolean,
  email: Schema.optional(Schema.String),
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  /** The two others who wrote last in a group. */
  groupAvatars: Schema.optional(
    Schema.Array(
      Schema.Struct({
        initials: Schema.String,
        tint: AvatarTint,
        avatarUrl: Schema.optional(Schema.String),
      }),
    ),
  ),
  lastMessage: ChatActivityView,
  unread: Schema.Number,
  /** The thread to open with it, because its newest unread reply is only there. */
  unreadThreadId: Schema.optional(Schema.String),
  /** Set while a message written here was not delivered, or waits for a connection. */
  unsent: Schema.optional(UnsentState),
  /** True for a copy that lists leave out because the chat shows under another account. */
  isRepeated: Schema.Boolean,
  /** True when the person is not in the address book of the app. */
  isUnsavedPerson: Schema.optional(Schema.Boolean),
  /** "unknown" shows no mark: nobody could tell, or it was too long ago. Always so for a group. */
  presence: ChatPresence,
});
export type DirectMessageView = typeof DirectMessageView.Type;

/** Reaction pill count on a chat message. */
export const ChatReactionView = Schema.Struct({
  emoji: Schema.String,
  key: Schema.optional(Schema.String),
  count: Schema.Number,
  meReacted: Schema.Boolean,
  /** Ids of others who reacted, as far as they are known. */
  by: Schema.optional(Schema.Array(Schema.String)),
});
export type ChatReactionView = typeof ChatReactionView.Type;

/** Run of message text sharing one style. */
export const ChatTextSpan = Schema.Struct({
  text: Schema.String,
  bold: Schema.optional(Schema.Boolean),
  italic: Schema.optional(Schema.Boolean),
  underline: Schema.optional(Schema.Boolean),
  strike: Schema.optional(Schema.Boolean),
  code: Schema.optional(Schema.Boolean),
  /** Text of a heading, with 1 as the largest. */
  heading: Schema.optional(Schema.Literals([1, 2, 3])),
  mention: Schema.optional(Schema.Boolean),
  /** The person a mention names, in the form of `ChatMessageView.authorId`. */
  personId: Schema.optional(Schema.String),
  /** The group a mention names, in lower case. */
  groupId: Schema.optional(Schema.String),
  /** The mention names a group the signed-in person is in. */
  isForMe: Schema.optional(Schema.Boolean),
  href: Schema.optional(Schema.String),
  /** The channel this text names, to open it in Airdust. */
  channelId: Schema.optional(Schema.String),
});
export type ChatTextSpan = typeof ChatTextSpan.Type;

/** The message a quote repeats, or one that somebody passed on. */
export const QuotedMessageView = Schema.Struct({
  /** Absent when it is not here and cannot be downloaded. */
  messageId: Schema.optional(Schema.String),
  /** Only for a message of another conversation. */
  channelId: Schema.optional(Schema.String),
  author: Schema.String,
  isSelf: Schema.Boolean,
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  time: Schema.String,
  /** Where it is from, as `Thread in #engineering`, when that is another conversation. */
  place: Schema.optional(Schema.String),
});
export type QuotedMessageView = typeof QuotedMessageView.Type;

/** Part of a message: prose, a quoted message, a code block, a table, or pictures between those. */
export const ChatBodyBlock = Schema.Struct({
  kind: Schema.Literals(["text", "quote", "code", "table", "pictures"]),
  /**
   * A table has a tab between cells, a line break between rows, and U+2028 between the lines of one
   * cell.
   */
  spans: Schema.Array(ChatTextSpan),
  /** What a code block is written in, as its author chose it. */
  language: Schema.optional(Schema.String),
  /** The first row of a table names its columns. */
  hasHeader: Schema.optional(Schema.Boolean),
  /** Whose words a quote repeats. Those are then without the name of who wrote them. */
  quoted: Schema.optional(QuotedMessageView),
  /**
   * Which files of the message stand here, in a block of pictures. The id of a file is the one of
   * its message and this one, with a colon between them.
   */
  pictureIds: Schema.optional(Schema.Array(Schema.String)),
});
export type ChatBodyBlock = typeof ChatBodyBlock.Type;

/** A message of the person as its text box opens, read from Teams or Slack at that moment. */
export const MessageToEdit = Schema.Struct({
  written: WrittenText,
  /** How many blocks at its start are messages it answers. They stay, and are not in the text. */
  answeredCount: Schema.Number,
});
export type MessageToEdit = typeof MessageToEdit.Type;

/** The message that a text still in its box answers, with enough of it to show there. */
export const AnsweredMessage = Schema.Struct({
  messageId: Schema.String,
  author: Schema.String,
  text: Schema.String,
});
export type AnsweredMessage = typeof AnsweredMessage.Type;

/** The emoji people of a workspace made themselves. In Teams these are the ones used in a chat. */
export const OwnEmojiList = Schema.Struct({
  workspace: Schema.String,
  names: Schema.Array(Schema.String),
  /** Changes whenever names or picture addresses in this workspace change. */
  version: Schema.optional(Schema.String),
  /** Where to add one, while the workspace is signed in. */
  addUrl: Schema.optional(Schema.String),
});
export type OwnEmojiList = typeof OwnEmojiList.Type;

/** How far a message written in Airdust has come. Absent once Teams or Slack has it. */
export const ChatDeliveryView = Schema.Struct({
  outboxId: Schema.String,
  /** The name the message box gave it. The window shows it under that name before it is stored. */
  sendId: Schema.optional(Schema.String),
  /** `waiting` is for a connection, after which it goes out on its own. */
  state: Schema.Literals(["sending", "waiting", "held", "failed", "uncertain"]),
  reason: Schema.optional(Schema.String),
  /** What Teams or Slack answered, when Airdust does not know what that means. */
  refusalCode: Schema.optional(Schema.String),
  /** True when Slack already holds uploaded file ids that Send again must reconcile first. */
  hasUploadedFiles: Schema.optional(Schema.Boolean),
  /** True when the message came from sharing a note rather than a chat composer. */
  isShared: Schema.optional(Schema.Boolean),
  /** True when a queued retry belongs to an uncertain message whose original may have arrived. */
  isUncertainRetry: Schema.optional(Schema.Boolean),
  /** True when only the person can tell whether it arrived, so it cannot be sent again. */
  canOnlyLook: Schema.optional(Schema.Boolean),
  /** True for the few seconds in which a message on its way can still be taken back. */
  canTakeBack: Schema.optional(Schema.Boolean),
  /**
   * The agent that sends this without having asked, and when it goes out unless it is stopped.
   * Nobody knows that moment while it waits for a connection.
   */
  sentBy: Schema.optional(
    Schema.Struct({ name: Schema.String, sendsAt: Schema.optional(Schema.Number) }),
  ),
});
export type ChatDeliveryView = typeof ChatDeliveryView.Type;

/** Somebody in a chat who may have seen a message. */
const ChatReaderView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  /** When they saw it, as `09:44`, `yesterday` or `23 Dec`, when that is known. */
  seenAt: Schema.optional(Schema.String),
});

/** Who in a chat saw an own message, and who gave no sign of that yet. */
export const ChatSeenView = Schema.Struct({
  by: Schema.Array(ChatReaderView),
  others: Schema.Array(ChatReaderView),
});
export type ChatSeenView = typeof ChatSeenView.Type;

/** Single chat message inside a channel, DM, or thread drawer. */
export const ChatMessageView = Schema.Struct({
  id: Schema.String,
  channelId: Schema.String,
  parentId: Schema.optional(Schema.String),
  /** Set for what the choice of new posts brings into the inbox. */
  comesWithPosts: Schema.optional(Schema.Boolean),
  author: Schema.String,
  /**
   * Tells people of one account apart, also when they share a name. Absent for an app and when the
   * provider did not say who wrote it.
   */
  authorId: Schema.optional(Schema.String),
  /** The app that wrote it, with the id its card is found by. */
  app: Schema.optional(
    Schema.Struct({ id: Schema.String, label: Schema.Literals(["App", "Workflow"]) }),
  ),
  isSelf: Schema.Boolean,
  authorEmail: Schema.optional(Schema.String),
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  time: Schema.String,
  createdAt: Schema.Number,
  dayLabel: Schema.String,
  compact: Schema.Boolean,
  body: Schema.String,
  blocks: Schema.Array(ChatBodyBlock),
  edited: Schema.optional(Schema.Boolean),
  /** True for what stays in the place of a deleted message. */
  isDeleted: Schema.optional(Schema.Boolean),
  /** Set where the quote it starts with is left out, because its thread already says that. */
  hasHiddenAnswer: Schema.optional(Schema.Boolean),
  /** Set in a thread where the quote it starts with is of another reply there. */
  answersReply: Schema.optional(Schema.Boolean),
  highlighted: Schema.Boolean,
  /** Counts delivered replies only. */
  replyCount: Schema.Number,
  /** Only in the timeline, and absent while a later reply is still missing here. */
  lastReply: Schema.optional(
    Schema.Struct({ author: Schema.String, isSelf: Schema.Boolean, time: Schema.String }),
  ),
  unsentReply: Schema.optional(UnsentState),
  replierAvatars: Schema.Array(
    Schema.Struct({
      initials: Schema.String,
      tint: AvatarTint,
      avatarUrl: Schema.optional(Schema.String),
    }),
  ),
  reactions: Schema.Array(ChatReactionView),
  attachments: Schema.Array(AttachmentView),
  links: Schema.Array(ChatLinkView),
  buttons: Schema.optional(Schema.Array(ChatButtonView)),
  delivery: Schema.optional(ChatDeliveryView),
  /** Only on the last own message somebody saw, and on the newest one when nobody saw that yet. */
  seen: Schema.optional(ChatSeenView),
});
export type ChatMessageView = typeof ChatMessageView.Type;

/** Person row inside the Channel Details inspector. */
export const ChannelMemberView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  isSelf: Schema.Boolean,
  presence: ChatPresence,
  /** Since when they are not there, as `14:20`, `yesterday` or `23 Dec`, when that is known. */
  awaySince: Schema.optional(Schema.String),
  /** Until when what they are doing lasts, as `10:15`, `tomorrow` or `Mon 4 Jan`, when known. */
  until: Schema.optional(Schema.String),
  dmId: Schema.optional(Schema.String),
});
export type ChannelMemberView = typeof ChannelMemberView.Type;

/** Who is in a conversation. */
export const ChatMembersView = Schema.Struct({
  /** False until Teams or Slack said who is in it. */
  isRead: Schema.Boolean,
  /** Can be more than the members listed, when not all of their names are known. */
  total: Schema.Number,
  members: Schema.Array(ChannelMemberView),
});
export type ChatMembersView = typeof ChatMembersView.Type;

/** People who are mentioned together, such as `@design-team` in Slack. */
export const ChatGroupView = Schema.Struct({
  /** What people call it, such as `Design team`. */
  name: Schema.String,
  description: Schema.optional(Schema.String),
  total: Schema.Number,
  /** Those in it whose names are known. */
  people: Schema.Array(ChannelMemberView),
});
export type ChatGroupView = typeof ChatGroupView.Type;

/** One person in Teams or Slack. What their source does not say is left out. */
export const ChatPersonView = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  role: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  avatarUrl: Schema.optional(Schema.String),
  isSelf: Schema.Boolean,
  presence: ChatPresence,
  /** Since when they are not there, as `14:20`, `yesterday` or `23 Dec`, when that is known. */
  awaySince: Schema.optional(Schema.String),
  /** Until when what they are doing lasts, as `10:15`, `tomorrow` or `Mon 4 Jan`, when known. */
  until: Schema.optional(Schema.String),
  /** What they wrote about themselves, such as `🎧 On the release`. */
  statusText: Schema.optional(Schema.String),
  /** Until when the user is free or busy today. Only their own calendars are known. */
  ownDay: Schema.optional(Schema.String),
  /** The first event of the next two weeks that both are in, such as `Planning` with `at 10:30`. */
  nextEvent: Schema.optional(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      when: Schema.String,
      startAt: Schema.Number,
      endAt: Schema.Number,
    }),
  ),
  /** When their calendar is taken today, earliest first. Absent when they do not share it. */
  busyToday: Schema.optional(
    Schema.Array(Schema.Struct({ startAt: Schema.Number, endAt: Schema.Number })),
  ),
  dmId: Schema.optional(Schema.String),
  /** Whether New chat knows them. It does not know apps, and people not looked up yet. */
  canStartChat: Schema.optional(Schema.Boolean),
  /** Starts a call in Teams or Slack. */
  callUrl: Schema.optional(Schema.String),
  /** The account Airdust itself calls them with. Absent when it cannot. */
  callAccountId: Schema.optional(Schema.String),
  /** The sign-in that call is made with. */
  callSignIn: Schema.optional(Schema.String),
});
export type ChatPersonView = typeof ChatPersonView.Type;

/** Someone who is calling right now. */
export const IncomingCallView = Schema.Struct({
  id: Schema.String,
  source: Schema.Literals(["teams", "slack"]),
  /** The conversation it is in. */
  channelId: Schema.String,
  callerName: Schema.String,
  avatarUrl: Schema.optional(Schema.String),
  /** Joins the call, with the sign-in named by `signIn`. */
  url: Schema.String,
  signIn: Schema.String,
  ringsUntil: Schema.Number,
});
export type IncomingCallView = typeof IncomingCallView.Type;

/** What of a conversation comes into the inbox. */
export const ChatNotifyView = Schema.Struct({
  /**
   * Posts are what people start in a channel, so without what apps write and replies in threads,
   * and every reply in a thread of the person.
   */
  reach: Schema.Literals(["everything", "posts", "mentions", "nothing"]),
  /** How long nothing comes in. */
  quietFor: Schema.optional(Schema.Literals(["hour", "tomorrow", "always"])),
});
export type ChatNotifyView = typeof ChatNotifyView.Type;

/** A file of a conversation, with the message it came with. */
const SharedFileView = Schema.Struct({
  ...AttachmentView.fields,
  messageId: Schema.String,
  /** The thread the message is in, when it is a reply. */
  parentId: Schema.optional(Schema.String),
  /** Who sent it and when, such as `Thabo, 09:39`. */
  sent: Schema.String,
});

/** A web address that was sent in a conversation. */
export const SharedLinkView = Schema.Struct({
  url: Schema.String,
  /** What the page is called, or the words that opened it. Absent for a bare address. */
  title: Schema.optional(Schema.String),
  /** Who sent it last and when, such as `Thabo, 09:39`. */
  sent: Schema.String,
});
export type SharedLinkView = typeof SharedLinkView.Type;

/** Right-hand Channel Details inspector payload. */
export const ChannelDetailsView = Schema.Struct({
  channelId: Schema.String,
  name: Schema.String,
  sourceLabel: Schema.String,
  /** What a channel is for. Empty when nobody wrote that, and in a chat. */
  topic: Schema.String,
  /** Zero when the provider does not say. */
  memberCount: Schema.Number,
  notify: ChatNotifyView,
  /** The latest pictures there is a small version of. */
  sharedPhotos: Schema.Array(SharedFileView),
  sharedFiles: Schema.Array(SharedFileView),
  /** People who wrote here, latest first. */
  recentWriters: Schema.Array(ChannelMemberView),
  /** How far the person has read, in Airdust or in Teams or Slack. Absent when neither says. */
  readUpToMs: Schema.optional(Schema.Number),
  /** When the person last had it open, such as `at 09:21`. Absent when they read on elsewhere. */
  lastLooked: Schema.optional(Schema.String),
  /** True while Teams or Slack has messages from before the ones stored here. */
  hasOlderMessages: Schema.Boolean,
});
export type ChannelDetailsView = typeof ChannelDetailsView.Type;

/** Result of opening an existing conversation or creating a new one. */
export const OpenOrCreateChatResult = Schema.Struct({
  channelId: Schema.String,
  created: Schema.Boolean,
});
export type OpenOrCreateChatResult = typeof OpenOrCreateChatResult.Type;
