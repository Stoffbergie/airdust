import * as Schema from "effect/Schema";

import {
  Availability,
  ChannelId,
  ConversationId,
  ConversationKind,
  EventId,
  MeetingResponseStatus,
  MeetingRsvpAction,
  MessageId,
  NonEmptyString,
  SettableAvailability,
  TeamId,
  TenantId,
  UserMri,
} from "./baseSchemas.ts";

export const EngineMode = Schema.Literals(["live", "readonly", "fake"]);
export type EngineMode = typeof EngineMode.Type;

export const EngineState = Schema.Literals(["ready", "syncing", "needsTeams", "error"]);
export type EngineState = typeof EngineState.Type;

export const EngineStatus = Schema.Struct({
  mode: EngineMode,
  state: EngineState,
  activeTenantId: Schema.NullOr(TenantId),
  realtimeConnected: Schema.Boolean,
  lastSyncAt: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
});
export type EngineStatus = typeof EngineStatus.Type;

export const Account = Schema.Struct({
  tenantId: TenantId,
  upn: Schema.String,
  displayName: Schema.String,
  skypeId: Schema.String,
  tenantName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
});
export type Account = typeof Account.Type;

export const PresenceInfo = Schema.Struct({
  mri: UserMri,
  availability: Availability,
  activity: Schema.String,
  statusMessage: Schema.NullOr(Schema.String),
});
export type PresenceInfo = typeof PresenceInfo.Type;

export const UserProfile = Schema.Struct({
  mri: UserMri,
  displayName: Schema.String,
  email: Schema.NullOr(Schema.String),
  jobTitle: Schema.NullOr(Schema.String),
  department: Schema.NullOr(Schema.String),
  companyName: Schema.NullOr(Schema.String),
  tenantName: Schema.NullOr(Schema.String),
  location: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
});
export type UserProfile = typeof UserProfile.Type;

export const ConversationMember = Schema.Struct({
  mri: UserMri,
  displayName: Schema.String,
  email: Schema.NullOr(Schema.String),
  role: Schema.String,
});
export type ConversationMember = typeof ConversationMember.Type;

export const MessageReaction = Schema.Struct({
  key: Schema.String,
  count: Schema.Int,
  userMris: Schema.Array(UserMri),
  selfReacted: Schema.Boolean,
});
export type MessageReaction = typeof MessageReaction.Type;

export const MessageAttachment = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  contentType: Schema.String,
  url: Schema.String,
  isImage: Schema.Boolean,
  sizeBytes: Schema.NullOr(Schema.Number),
});
export type MessageAttachment = typeof MessageAttachment.Type;

export const MessageQuote = Schema.Struct({
  messageId: Schema.NullOr(Schema.String),
  authorName: Schema.String,
  content: Schema.String,
  timestamp: Schema.NullOr(Schema.String),
});
export type MessageQuote = typeof MessageQuote.Type;

export const MessageMention = Schema.Struct({
  mri: UserMri,
  displayName: Schema.String,
});
export type MessageMention = typeof MessageMention.Type;

export const AdaptiveCardTone = Schema.Literals([
  "default",
  "accent",
  "good",
  "warning",
  "attention",
]);
export type AdaptiveCardTone = typeof AdaptiveCardTone.Type;

export const AdaptiveCardFact = Schema.Struct({
  title: Schema.String,
  value: Schema.String,
});
export type AdaptiveCardFact = typeof AdaptiveCardFact.Type;

export const AdaptiveCardAction = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
  style: Schema.Literals(["default", "positive", "destructive"]),
});
export type AdaptiveCardAction = typeof AdaptiveCardAction.Type;

export const AdaptiveCardBlock = Schema.Union([
  Schema.TaggedStruct("Text", {
    text: Schema.String,
    weight: Schema.Literals(["default", "bolder", "lighter"]),
    size: Schema.Literals(["small", "default", "medium", "large"]),
    color: Schema.Literals(["default", "accent", "good", "warning", "attention", "subtle"]),
    isSubtle: Schema.Boolean,
  }),
  Schema.TaggedStruct("Facts", {
    items: Schema.Array(AdaptiveCardFact),
  }),
  Schema.TaggedStruct("Image", {
    url: Schema.String,
    alt: Schema.String,
  }),
  Schema.TaggedStruct("Code", {
    code: Schema.String,
    language: Schema.NullOr(Schema.String),
  }),
]);
export type AdaptiveCardBlock = typeof AdaptiveCardBlock.Type;

export const MessageCard = Schema.Struct({
  id: Schema.String,
  provider: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  subtitle: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  accent: AdaptiveCardTone,
  blocks: Schema.Array(AdaptiveCardBlock),
  actions: Schema.Array(AdaptiveCardAction),
});
export type MessageCard = typeof MessageCard.Type;

export const Message = Schema.Struct({
  id: MessageId,
  conversationId: ConversationId,
  tenantId: TenantId,
  rootMessageId: Schema.NullOr(MessageId),
  subject: Schema.NullOr(Schema.String),
  fromMri: Schema.String,
  fromDisplayName: Schema.String,
  contentHtml: Schema.String,
  plainText: Schema.String,
  messageType: Schema.String,
  createdAt: Schema.String,
  editedAt: Schema.NullOr(Schema.String),
  deleted: Schema.Boolean,
  isSelf: Schema.Boolean,
  pinned: Schema.Boolean,
  bookmarked: Schema.Boolean,
  reactions: Schema.Array(MessageReaction),
  attachments: Schema.Array(MessageAttachment),
  cards: Schema.Array(MessageCard),
  quote: Schema.NullOr(MessageQuote),
  mentions: Schema.Array(MessageMention),
  replyCount: Schema.Int,
  readByCount: Schema.Int,
  clientMessageId: Schema.optional(Schema.NullOr(Schema.String)),
});
export type Message = typeof Message.Type;

export const BookmarkedMessage = Schema.Struct({
  message: Message,
  conversationTitle: Schema.String,
  conversationKind: ConversationKind,
});
export type BookmarkedMessage = typeof BookmarkedMessage.Type;

export const Conversation = Schema.Struct({
  id: ConversationId,
  tenantId: TenantId,
  kind: ConversationKind,
  title: Schema.String,
  teamId: Schema.NullOr(TeamId),
  teamName: Schema.NullOr(Schema.String),
  channelName: Schema.NullOr(Schema.String),
  lastMessageText: Schema.String,
  lastMessageAt: Schema.NullOr(Schema.String),
  lastMessageFrom: Schema.NullOr(Schema.String),
  unreadCount: Schema.Int,
  isUnread: Schema.Boolean,
  favorite: Schema.Boolean,
  muted: Schema.Boolean,
  saved: Schema.Boolean,
  snoozedUntil: Schema.NullOr(Schema.String),
  memberCount: Schema.Int,
  members: Schema.Array(ConversationMember),
  otherMri: Schema.NullOr(UserMri),
  consumptionHorizon: Schema.NullOr(Schema.String),
});
export type Conversation = typeof Conversation.Type;

export const Channel = Schema.Struct({
  id: ChannelId,
  teamId: TeamId,
  tenantId: TenantId,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  isGeneral: Schema.Boolean,
  isFavorite: Schema.Boolean,
  unreadCount: Schema.Int,
  lastMessageAt: Schema.NullOr(Schema.String),
});
export type Channel = typeof Channel.Type;

export const Team = Schema.Struct({
  id: TeamId,
  tenantId: TenantId,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  channels: Schema.Array(Channel),
});
export type Team = typeof Team.Type;

export const CalendarAttendee = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  responseStatus: MeetingResponseStatus,
});
export type CalendarAttendee = typeof CalendarAttendee.Type;

export const CalendarEvent = Schema.Struct({
  id: EventId,
  tenantId: TenantId,
  subject: Schema.String,
  organizerName: Schema.String,
  organizerEmail: Schema.NullOr(Schema.String),
  startAt: Schema.String,
  endAt: Schema.String,
  isAllDay: Schema.Boolean,
  location: Schema.NullOr(Schema.String),
  joinUrl: Schema.NullOr(Schema.String),
  conversationId: Schema.NullOr(ConversationId),
  responseStatus: MeetingResponseStatus,
  isOnlineMeeting: Schema.Boolean,
  attendees: Schema.Array(CalendarAttendee),
});
export type CalendarEvent = typeof CalendarEvent.Type;

export const ActivityKind = Schema.Literals(["mention", "reaction", "reply", "unread"]);
export type ActivityKind = typeof ActivityKind.Type;

export const ActivityItem = Schema.Struct({
  id: Schema.String,
  tenantId: TenantId,
  kind: ActivityKind,
  conversationId: ConversationId,
  conversationTitle: Schema.String,
  messageId: MessageId,
  rootMessageId: Schema.optional(Schema.NullOr(MessageId)),
  actorName: Schema.String,
  preview: Schema.String,
  createdAt: Schema.String,
  isUnread: Schema.Boolean,
});
export type ActivityItem = typeof ActivityItem.Type;

export const SearchResult = Schema.Struct({
  messageId: MessageId,
  conversationId: ConversationId,
  rootMessageId: Schema.NullOr(MessageId),
  conversationTitle: Schema.String,
  conversationKind: ConversationKind,
  fromDisplayName: Schema.String,
  snippet: Schema.String,
  createdAt: Schema.String,
});
export type SearchResult = typeof SearchResult.Type;

export const ReadReceiptReader = Schema.Struct({
  userMri: UserMri,
  displayName: Schema.String,
  readUpToMs: Schema.Number,
  readAtMs: Schema.NullOr(Schema.Number),
});
export type ReadReceiptReader = typeof ReadReceiptReader.Type;

export const IncomingMessageNotice = Schema.Struct({
  messageId: MessageId,
  rootMessageId: Schema.optional(Schema.NullOr(MessageId)),
  fromDisplayName: Schema.String,
  preview: Schema.String,
  isSelf: Schema.Boolean,
  mentionsSelf: Schema.optional(Schema.Boolean),
  syntheticMessageId: Schema.optional(Schema.Boolean),
  conversationTitle: Schema.optional(Schema.String),
});
export type IncomingMessageNotice = typeof IncomingMessageNotice.Type;

export const MessagePage = Schema.Struct({
  messages: Schema.Array(Message),
  nextBefore: Schema.NullOr(Schema.String),
  hasMore: Schema.Boolean,
  readReceipts: Schema.optional(Schema.Array(ReadReceiptReader)),
});
export type MessagePage = typeof MessagePage.Type;

export const TeamsChange = Schema.Union([
  Schema.TaggedStruct("ConversationsUpdated", {
    tenantId: TenantId,
    conversationIds: Schema.Array(ConversationId),
  }),
  Schema.TaggedStruct("MessagesUpdated", {
    tenantId: TenantId,
    conversationId: ConversationId,
    incoming: Schema.optional(IncomingMessageNotice),
  }),
  Schema.TaggedStruct("TypingIndicator", {
    tenantId: TenantId,
    conversationId: ConversationId,
    userMri: UserMri,
    displayName: Schema.String,
    isTyping: Schema.Boolean,
    expiresAt: Schema.String,
  }),
  Schema.TaggedStruct("ActivityUpdated", {
    tenantId: TenantId,
  }),
  Schema.TaggedStruct("SnoozeExpired", {
    tenantId: TenantId,
    conversationId: ConversationId,
    title: Schema.String,
  }),
  Schema.TaggedStruct("PresenceUpdated", {
    tenantId: TenantId,
    mris: Schema.Array(UserMri),
  }),
  Schema.TaggedStruct("TeamsUpdated", {
    tenantId: TenantId,
  }),
  Schema.TaggedStruct("CalendarUpdated", {
    tenantId: TenantId,
  }),
  Schema.TaggedStruct("AccountsUpdated", {}),
]);
export type TeamsChange = typeof TeamsChange.Type;

export const SwitchAccountInput = Schema.Struct({
  tenantId: TenantId,
});
export type SwitchAccountInput = typeof SwitchAccountInput.Type;

export const GetCountsInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
});
export type GetCountsInput = typeof GetCountsInput.Type;

export const ListConversationsInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  filter: Schema.optional(Schema.Literals(["all", "unread", "favorites", "saved", "snoozed"])),
  kinds: Schema.optional(Schema.Array(ConversationKind)),
  query: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Int),
});
export type ListConversationsInput = typeof ListConversationsInput.Type;

export const GetConversationInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
});
export type GetConversationInput = typeof GetConversationInput.Type;

export const ListMessagesInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  rootMessageId: Schema.optional(MessageId),
  before: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Int),
});
export type ListMessagesInput = typeof ListMessagesInput.Type;

export const SendMessageInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  content: NonEmptyString,
  format: Schema.optional(Schema.Literals(["text", "html"])),
  subject: Schema.optional(Schema.String),
  rootMessageId: Schema.optional(MessageId),
  replyToMessageId: Schema.optional(MessageId),
  mentions: Schema.optional(Schema.Array(MessageMention)),
  clientMessageId: Schema.optional(Schema.String),
});
export type SendMessageInput = typeof SendMessageInput.Type;

export const ForwardMessageInput = Schema.Struct({
  sourceConversationId: ConversationId,
  messageId: MessageId,
  targetConversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  comment: Schema.optional(Schema.String),
});
export type ForwardMessageInput = typeof ForwardMessageInput.Type;

export const PinMessageInput = Schema.Struct({
  conversationId: ConversationId,
  messageId: MessageId,
  tenantId: Schema.optional(TenantId),
  pinned: Schema.Boolean,
});
export type PinMessageInput = typeof PinMessageInput.Type;

export const BookmarkMessageInput = Schema.Struct({
  conversationId: ConversationId,
  messageId: MessageId,
  tenantId: Schema.optional(TenantId),
  bookmarked: Schema.Boolean,
});
export type BookmarkMessageInput = typeof BookmarkMessageInput.Type;

export const ListBookmarkedMessagesInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  limit: Schema.optional(Schema.Int),
});
export type ListBookmarkedMessagesInput = typeof ListBookmarkedMessagesInput.Type;

export const EditMessageInput = Schema.Struct({
  conversationId: ConversationId,
  messageId: MessageId,
  tenantId: Schema.optional(TenantId),
  content: NonEmptyString,
  format: Schema.optional(Schema.Literals(["text", "html"])),
});
export type EditMessageInput = typeof EditMessageInput.Type;

export const DeleteMessageInput = Schema.Struct({
  conversationId: ConversationId,
  messageId: MessageId,
  tenantId: Schema.optional(TenantId),
});
export type DeleteMessageInput = typeof DeleteMessageInput.Type;

export const ReactMessageInput = Schema.Struct({
  conversationId: ConversationId,
  messageId: MessageId,
  tenantId: Schema.optional(TenantId),
  reactionKey: NonEmptyString,
  action: Schema.Literals(["add", "remove"]),
});
export type ReactMessageInput = typeof ReactMessageInput.Type;

export const MarkConversationReadInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  read: Schema.Boolean,
});
export type MarkConversationReadInput = typeof MarkConversationReadInput.Type;

export const SetFavoriteInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  favorite: Schema.Boolean,
});
export type SetFavoriteInput = typeof SetFavoriteInput.Type;

export const SetSavedInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  saved: Schema.Boolean,
});
export type SetSavedInput = typeof SetSavedInput.Type;

export const SetMutedInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  muted: Schema.Boolean,
});
export type SetMutedInput = typeof SetMutedInput.Type;

export const SendTypingInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
});
export type SendTypingInput = typeof SendTypingInput.Type;

export const SnoozeConversationInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  until: Schema.NullOr(Schema.String),
});
export type SnoozeConversationInput = typeof SnoozeConversationInput.Type;

export const CreateChatInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  memberMris: Schema.Array(UserMri).check(Schema.isMinLength(1)),
  topic: Schema.optional(Schema.String),
  initialMessage: Schema.optional(Schema.String),
});
export type CreateChatInput = typeof CreateChatInput.Type;

export const SearchMessagesInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  query: NonEmptyString,
  conversationId: Schema.optional(ConversationId),
  limit: Schema.optional(Schema.Int),
});
export type SearchMessagesInput = typeof SearchMessagesInput.Type;

export const ListTeamsInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
});
export type ListTeamsInput = typeof ListTeamsInput.Type;

export const ListCalendarInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  startAt: Schema.optional(Schema.String),
  endAt: Schema.optional(Schema.String),
});
export type ListCalendarInput = typeof ListCalendarInput.Type;

export const RsvpMeetingInput = Schema.Struct({
  eventId: EventId,
  tenantId: Schema.optional(TenantId),
  action: MeetingRsvpAction,
  comment: Schema.optional(Schema.String),
});
export type RsvpMeetingInput = typeof RsvpMeetingInput.Type;

export const SearchPeopleInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  query: NonEmptyString,
  limit: Schema.optional(Schema.Int),
});
export type SearchPeopleInput = typeof SearchPeopleInput.Type;

export const GetPresenceInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  mris: Schema.Array(UserMri),
});
export type GetPresenceInput = typeof GetPresenceInput.Type;

export const SetAvailabilityInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  availability: SettableAvailability,
  statusMessage: Schema.optional(Schema.NullOr(Schema.String)),
});
export type SetAvailabilityInput = typeof SetAvailabilityInput.Type;

export const ListActivityInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  allTenants: Schema.optional(Schema.Boolean),
  unreadOnly: Schema.optional(Schema.Boolean),
  limit: Schema.optional(Schema.Int),
});
export type ListActivityInput = typeof ListActivityInput.Type;

export const MarkActivityReadInput = Schema.Struct({
  tenantId: Schema.optional(TenantId),
  itemIds: Schema.optional(Schema.Array(NonEmptyString)),
  all: Schema.optional(Schema.Boolean),
  allTenants: Schema.optional(Schema.Boolean),
});
export type MarkActivityReadInput = typeof MarkActivityReadInput.Type;

export const SendAttachmentInput = Schema.Struct({
  conversationId: ConversationId,
  tenantId: Schema.optional(TenantId),
  fileName: NonEmptyString,
  mimeType: NonEmptyString,
  dataBase64: NonEmptyString,
  caption: Schema.optional(Schema.String),
  rootMessageId: Schema.optional(MessageId),
});
export type SendAttachmentInput = typeof SendAttachmentInput.Type;

export const ScopeCounts = Schema.Struct({
  unreadChats: Schema.Int,
  unreadChannels: Schema.Int,
  unreadActivity: Schema.Int,
  savedCount: Schema.Int,
  bookmarkedCount: Schema.Int,
  snoozedCount: Schema.Int,
  upcomingMeetingsToday: Schema.Int,
});
export type ScopeCounts = typeof ScopeCounts.Type;
