import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import {
  ConversationNotFoundError,
  EventNotFoundError,
  InvalidInputError,
  MessageNotFoundError,
  ReadOnlyModeError,
  TeamsApiError,
  TeamsAuthUnavailableError,
} from "./errors.ts";
import {
  Account,
  ActivityItem,
  CalendarEvent,
  Conversation,
  CreateChatInput,
  DeleteMessageInput,
  EditMessageInput,
  EngineStatus,
  GetConversationInput,
  GetPresenceInput,
  ListActivityInput,
  ListCalendarInput,
  ListConversationsInput,
  ListMessagesInput,
  ListTeamsInput,
  MarkConversationReadInput,
  Message,
  MessagePage,
  PresenceInfo,
  ReactMessageInput,
  RsvpMeetingInput,
  ScopeCounts,
  SearchMessagesInput,
  SearchPeopleInput,
  SearchResult,
  SendAttachmentInput,
  SendMessageInput,
  SetAvailabilityInput,
  SetFavoriteInput,
  SetSavedInput,
  SnoozeConversationInput,
  SwitchAccountInput,
  Team,
  TeamsChange,
  UserProfile,
} from "./teams.ts";
import {
  CreatedLocalConnection,
  CreateLocalConnectionInput,
  LocalAccessError,
  LocalActivityEntry,
  LocalConnection,
  RevokeLocalConnectionInput,
  UpdateLocalConnectionInput,
} from "./localAccess.ts";
import { SelectThemeInput, SetThemeModeInput, ThemeRefusedError, ThemeState } from "./theme.ts";

export const TEAMDUST_METHODS = {
  engineGetStatus: "engine.getStatus",
  engineSubscribeStatus: "engine.subscribeStatus",
  engineSyncNow: "engine.syncNow",
  accountsList: "accounts.list",
  accountsSwitch: "accounts.switch",
  countsGet: "counts.get",
  conversationsList: "conversations.list",
  conversationsGet: "conversations.get",
  conversationsCreate: "conversations.create",
  conversationsMarkRead: "conversations.markRead",
  conversationsSetFavorite: "conversations.setFavorite",
  conversationsSetSaved: "conversations.setSaved",
  conversationsSnooze: "conversations.snooze",
  messagesList: "messages.list",
  messagesSend: "messages.send",
  messagesSendAttachment: "messages.sendAttachment",
  messagesEdit: "messages.edit",
  messagesDelete: "messages.delete",
  messagesReact: "messages.react",
  messagesSearch: "messages.search",
  teamsList: "teams.list",
  calendarList: "calendar.list",
  calendarRsvp: "calendar.rsvp",
  activityList: "activity.list",
  peopleSearch: "people.search",
  presenceGet: "presence.get",
  presenceSet: "presence.set",
  changesSubscribe: "changes.subscribe",
  themesList: "themes.list",
  themesSelect: "themes.select",
  themesSetAppearance: "themes.setAppearance",
  themesSubscribe: "themes.subscribe",
  localAccessList: "localAccess.list",
  localAccessCreate: "localAccess.create",
  localAccessUpdate: "localAccess.update",
  localAccessRevoke: "localAccess.revoke",
  localAccessActivity: "localAccess.activity",
} as const;

const teamsDomainErrors = Schema.Union([
  TeamsAuthUnavailableError,
  TeamsApiError,
  ConversationNotFoundError,
  MessageNotFoundError,
  EventNotFoundError,
  ReadOnlyModeError,
  InvalidInputError,
]);

export class TeamdustRpcGroup extends RpcGroup.make(
  Rpc.make(TEAMDUST_METHODS.engineGetStatus, {
    success: EngineStatus,
  }),
  Rpc.make(TEAMDUST_METHODS.engineSubscribeStatus, {
    success: EngineStatus,
    stream: true,
  }),
  Rpc.make(TEAMDUST_METHODS.engineSyncNow, {
    success: EngineStatus,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.accountsList, {
    success: Schema.Array(Account),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.accountsSwitch, {
    payload: SwitchAccountInput,
    success: EngineStatus,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.countsGet, {
    success: ScopeCounts,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.conversationsList, {
    payload: ListConversationsInput,
    success: Schema.Array(Conversation),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.conversationsGet, {
    payload: GetConversationInput,
    success: Conversation,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.conversationsCreate, {
    payload: CreateChatInput,
    success: Conversation,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.conversationsMarkRead, {
    payload: MarkConversationReadInput,
    success: Conversation,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.conversationsSetFavorite, {
    payload: SetFavoriteInput,
    success: Conversation,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.conversationsSetSaved, {
    payload: SetSavedInput,
    success: Conversation,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.conversationsSnooze, {
    payload: SnoozeConversationInput,
    success: Conversation,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.messagesList, {
    payload: ListMessagesInput,
    success: MessagePage,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.messagesSend, {
    payload: SendMessageInput,
    success: Message,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.messagesSendAttachment, {
    payload: SendAttachmentInput,
    success: Message,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.messagesEdit, {
    payload: EditMessageInput,
    success: Message,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.messagesDelete, {
    payload: DeleteMessageInput,
    success: Schema.Struct({ deleted: Schema.Literal(true) }),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.messagesReact, {
    payload: ReactMessageInput,
    success: Message,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.messagesSearch, {
    payload: SearchMessagesInput,
    success: Schema.Array(SearchResult),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.teamsList, {
    payload: ListTeamsInput,
    success: Schema.Array(Team),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.calendarList, {
    payload: ListCalendarInput,
    success: Schema.Array(CalendarEvent),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.calendarRsvp, {
    payload: RsvpMeetingInput,
    success: CalendarEvent,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.activityList, {
    payload: ListActivityInput,
    success: Schema.Array(ActivityItem),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.peopleSearch, {
    payload: SearchPeopleInput,
    success: Schema.Array(UserProfile),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.presenceGet, {
    payload: GetPresenceInput,
    success: Schema.Array(PresenceInfo),
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.presenceSet, {
    payload: SetAvailabilityInput,
    success: PresenceInfo,
    error: teamsDomainErrors,
  }),
  Rpc.make(TEAMDUST_METHODS.changesSubscribe, {
    success: TeamsChange,
    stream: true,
  }),
  Rpc.make(TEAMDUST_METHODS.themesList, {
    success: ThemeState,
  }),
  Rpc.make(TEAMDUST_METHODS.themesSelect, {
    payload: SelectThemeInput,
    success: ThemeState,
    error: ThemeRefusedError,
  }),
  Rpc.make(TEAMDUST_METHODS.themesSetAppearance, {
    payload: SetThemeModeInput,
    success: ThemeState,
    error: ThemeRefusedError,
  }),
  Rpc.make(TEAMDUST_METHODS.themesSubscribe, {
    success: ThemeState,
    stream: true,
  }),
  Rpc.make(TEAMDUST_METHODS.localAccessList, {
    success: Schema.Array(LocalConnection),
  }),
  Rpc.make(TEAMDUST_METHODS.localAccessCreate, {
    payload: CreateLocalConnectionInput,
    success: CreatedLocalConnection,
    error: LocalAccessError,
  }),
  Rpc.make(TEAMDUST_METHODS.localAccessUpdate, {
    payload: UpdateLocalConnectionInput,
    success: LocalConnection,
    error: LocalAccessError,
  }),
  Rpc.make(TEAMDUST_METHODS.localAccessRevoke, {
    payload: RevokeLocalConnectionInput,
    success: Schema.Struct({ revoked: Schema.Literal(true) }),
    error: LocalAccessError,
  }),
  Rpc.make(TEAMDUST_METHODS.localAccessActivity, {
    success: Schema.Array(LocalActivityEntry),
  }),
) {}
