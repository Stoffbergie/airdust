import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type {
  Account,
  ActivityItem,
  BookmarkedMessage,
  BookmarkMessageInput,
  CalendarEvent,
  Conversation,
  ConversationNotFoundError,
  CreateChatInput,
  DeleteMessageInput,
  EditMessageInput,
  EngineStatus,
  EventNotFoundError,
  ForwardMessageInput,
  GetConversationInput,
  GetCountsInput,
  GetPresenceInput,
  InvalidInputError,
  ListActivityInput,
  ListBookmarkedMessagesInput,
  ListCalendarInput,
  ListConversationsInput,
  ListMessagesInput,
  ListTeamsInput,
  MarkActivityReadInput,
  MarkConversationReadInput,
  Message,
  MessageNotFoundError,
  MessagePage,
  PinMessageInput,
  PresenceInfo,
  ReactMessageInput,
  ReadOnlyModeError,
  RsvpMeetingInput,
  ScopeCounts,
  SearchMessagesInput,
  SearchPeopleInput,
  SearchResult,
  SendAttachmentInput,
  SendMessageInput,
  SendTypingInput,
  SetAvailabilityInput,
  SetFavoriteInput,
  SetMutedInput,
  SetSavedInput,
  SnoozeConversationInput,
  SwitchAccountInput,
  Team,
  TeamsApiError,
  TeamsAuthUnavailableError,
  TeamsChange,
  TenantMismatchError,
  UserProfile,
} from "@teamdust/contracts";

export type TeamsServiceError =
  | TeamsAuthUnavailableError
  | TeamsApiError
  | ConversationNotFoundError
  | MessageNotFoundError
  | EventNotFoundError
  | ReadOnlyModeError
  | InvalidInputError
  | TenantMismatchError;

/** Unified service boundary implemented by both LiveTeamsService and FakeTeamsService. */
export class TeamsService extends Context.Service<
  TeamsService,
  {
    readonly getStatus: Effect.Effect<EngineStatus>;
    readonly statusChanges: Stream.Stream<EngineStatus>;
    readonly syncNow: Effect.Effect<EngineStatus, TeamsServiceError>;
    readonly reconnectRealtime: Effect.Effect<EngineStatus, TeamsServiceError>;
    readonly listAccounts: Effect.Effect<ReadonlyArray<Account>, TeamsServiceError>;
    readonly switchAccount: (
      input: SwitchAccountInput,
    ) => Effect.Effect<EngineStatus, TeamsServiceError>;
    readonly getCounts: (input?: GetCountsInput) => Effect.Effect<ScopeCounts, TeamsServiceError>;
    readonly listConversations: (
      input: ListConversationsInput,
    ) => Effect.Effect<ReadonlyArray<Conversation>, TeamsServiceError>;
    readonly getConversation: (
      input: GetConversationInput,
    ) => Effect.Effect<Conversation, TeamsServiceError>;
    readonly createChat: (input: CreateChatInput) => Effect.Effect<Conversation, TeamsServiceError>;
    readonly markConversationRead: (
      input: MarkConversationReadInput,
    ) => Effect.Effect<Conversation, TeamsServiceError>;
    readonly setFavorite: (
      input: SetFavoriteInput,
    ) => Effect.Effect<Conversation, TeamsServiceError>;
    readonly setMuted: (input: SetMutedInput) => Effect.Effect<Conversation, TeamsServiceError>;
    readonly setSaved: (input: SetSavedInput) => Effect.Effect<Conversation, TeamsServiceError>;
    readonly snoozeConversation: (
      input: SnoozeConversationInput,
    ) => Effect.Effect<Conversation, TeamsServiceError>;
    readonly listMessages: (
      input: ListMessagesInput,
    ) => Effect.Effect<MessagePage, TeamsServiceError>;
    readonly sendMessage: (input: SendMessageInput) => Effect.Effect<Message, TeamsServiceError>;
    readonly sendTyping: (
      input: SendTypingInput,
    ) => Effect.Effect<{ readonly sent: boolean }, TeamsServiceError>;
    readonly sendAttachment: (
      input: SendAttachmentInput,
    ) => Effect.Effect<Message, TeamsServiceError>;
    readonly forwardMessage: (
      input: ForwardMessageInput,
    ) => Effect.Effect<Message, TeamsServiceError>;
    readonly editMessage: (input: EditMessageInput) => Effect.Effect<Message, TeamsServiceError>;
    readonly deleteMessage: (
      input: DeleteMessageInput,
    ) => Effect.Effect<{ readonly deleted: true }, TeamsServiceError>;
    readonly reactMessage: (input: ReactMessageInput) => Effect.Effect<Message, TeamsServiceError>;
    readonly pinMessage: (input: PinMessageInput) => Effect.Effect<Message, TeamsServiceError>;
    readonly bookmarkMessage: (
      input: BookmarkMessageInput,
    ) => Effect.Effect<Message, TeamsServiceError>;
    readonly listBookmarkedMessages: (
      input: ListBookmarkedMessagesInput,
    ) => Effect.Effect<ReadonlyArray<BookmarkedMessage>, TeamsServiceError>;
    readonly searchMessages: (
      input: SearchMessagesInput,
    ) => Effect.Effect<ReadonlyArray<SearchResult>, TeamsServiceError>;
    readonly listTeams: (
      input: ListTeamsInput,
    ) => Effect.Effect<ReadonlyArray<Team>, TeamsServiceError>;
    readonly listCalendar: (
      input: ListCalendarInput,
    ) => Effect.Effect<ReadonlyArray<CalendarEvent>, TeamsServiceError>;
    readonly rsvpMeeting: (
      input: RsvpMeetingInput,
    ) => Effect.Effect<CalendarEvent, TeamsServiceError>;
    readonly listActivity: (
      input: ListActivityInput,
    ) => Effect.Effect<ReadonlyArray<ActivityItem>, TeamsServiceError>;
    readonly markActivityRead: (
      input: MarkActivityReadInput,
    ) => Effect.Effect<{ readonly updated: number }, TeamsServiceError>;
    readonly searchPeople: (
      input: SearchPeopleInput,
    ) => Effect.Effect<ReadonlyArray<UserProfile>, TeamsServiceError>;
    readonly getPresence: (
      input: GetPresenceInput,
    ) => Effect.Effect<ReadonlyArray<PresenceInfo>, TeamsServiceError>;
    readonly setAvailability: (
      input: SetAvailabilityInput,
    ) => Effect.Effect<PresenceInfo, TeamsServiceError>;
    readonly changes: Stream.Stream<TeamsChange>;
  }
>()("@teamdust/server/teams/TeamsService") {}
