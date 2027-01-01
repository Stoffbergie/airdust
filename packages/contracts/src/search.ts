import * as Schema from "effect/Schema";

import { ChatSourceId, SourceKind } from "./accounts.ts";
import { AvatarTint } from "./inbox.ts";

/** Single ranked search result hit returned by the Search Worker. */
export const SearchHitView = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["mail", "channel", "calendar", "agent", "note", "reminder", "attachment"]),
  source: SourceKind,
  accountId: Schema.String,
  title: Schema.String,
  subtitle: Schema.String,
  snippet: Schema.String,
  time: Schema.String,
  /** Only for a connection. */
  atMs: Schema.optional(Schema.Number),
  /** The conversation a mail is in. Only for a connection. */
  mailThreadId: Schema.optional(Schema.String),
  initials: Schema.optional(Schema.String),
  tint: Schema.optional(AvatarTint),
  avatarUrl: Schema.optional(Schema.String),
  senderEmail: Schema.optional(Schema.String),
  channelId: Schema.optional(Schema.String),
  threadParentId: Schema.optional(Schema.String),
  calendarDayNum: Schema.optional(Schema.Number),
  targetSection: Schema.Literals(["inbox", "chats", "calendar", "agents"]),
  targetId: Schema.String,
  score: Schema.Number,
});
export type SearchHitView = typeof SearchHitView.Type;

/** Complete Command Palette response with grouped hits and live query latency. */
export const GlobalSearchResponse = Schema.Struct({
  query: Schema.String,
  correctedQuery: Schema.optional(Schema.String),
  durationMs: Schema.Number,
  sourceCount: Schema.Number,
  bestMatch: Schema.optional(SearchHitView),
  related: Schema.Array(SearchHitView),
  /** Whether more may match than a connection's search can page to. */
  mayHaveMore: Schema.optional(Schema.Boolean),
  channels: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      source: ChatSourceId,
      name: Schema.String,
      topic: Schema.String,
      workspaceName: Schema.String,
    }),
  ),
  attachments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      source: SourceKind,
      accountId: Schema.String,
      name: Schema.String,
      author: Schema.String,
      atMs: Schema.Number,
      sizeLabel: Schema.String,
      mimeType: Schema.String,
      targetSection: Schema.Literals(["inbox", "chats"]),
      targetId: Schema.String,
      itemId: Schema.String,
      channelId: Schema.optional(Schema.String),
      threadParentId: Schema.optional(Schema.String),
    }),
  ),
});
export type GlobalSearchResponse = typeof GlobalSearchResponse.Type;

/** A kind of thing the search window lists together. */
export const SearchResultKind = Schema.Literals([
  "mail",
  "chat",
  "event",
  "note",
  "reminder",
  "file",
  "person",
]);
export type SearchResultKind = typeof SearchResultKind.Type;

/** What a stretch of the typed text was read as. */
export const SearchPartKind = Schema.Literals(["who", "when", "kind", "word"]);
export type SearchPartKind = typeof SearchPartKind.Type;

/** One thing the search window found, with what it takes to open exactly that. */
export const SearchResultView = Schema.Struct({
  id: Schema.String,
  kind: SearchResultKind,
  source: SourceKind,
  accountId: Schema.String,
  title: Schema.String,
  /** The small text after the title. */
  note: Schema.String,
  /** Who wrote a chat message, as `Thabo` or `You`. */
  writer: Schema.optional(Schema.String),
  /** When it is from, or starts. */
  atMs: Schema.optional(Schema.Number),
  isAllDay: Schema.optional(Schema.Boolean),
  /** The person or chat whose picture it has. */
  initials: Schema.optional(Schema.String),
  tint: Schema.optional(AvatarTint),
  avatarUrl: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  /** Who someone in a chat account is there, to start a chat with them or to look them up. */
  personId: Schema.optional(Schema.String),
  /** Set for something in a channel, which has no person's picture. */
  isInChannel: Schema.optional(Schema.Boolean),
  /** What opens: a message, an event, a note, a reminder, or nothing for a whole chat. */
  targetId: Schema.optional(Schema.String),
  chatId: Schema.optional(Schema.String),
  /** The chat that lists show, when Slack has the one of `chatId` in several accounts. */
  shownChatId: Schema.optional(Schema.String),
  threadParentId: Schema.optional(Schema.String),
});
export type SearchResultView = typeof SearchResultView.Type;

/** The newest message of a channel, for the list of all channels. */
export const ChannelLatestView = Schema.Struct({
  chatId: Schema.String,
  atMs: Schema.Number,
  preview: Schema.String,
});
export type ChannelLatestView = typeof ChannelLatestView.Type;

/** Who is in every chat, to find one by a person. */
export const ChatPeopleView = Schema.Struct({
  names: Schema.Array(Schema.String),
  /** The places in `names` of the people in a chat, by its id. */
  chats: Schema.Record(Schema.String, Schema.Array(Schema.Number)),
});
export type ChatPeopleView = typeof ChatPeopleView.Type;

/** A search close to one that found nothing, and what it would find. */
export const CloseSearchView = Schema.Struct({
  query: Schema.String,
  /** The stretch of the typed text it leaves out. Nothing when it only spells a word differently. */
  leftOut: Schema.optional(Schema.Struct({ start: Schema.Number, end: Schema.Number })),
  first: SearchResultView,
  count: Schema.Number,
  /** Whether there are more than the count says. */
  hasMore: Schema.Boolean,
});
export type CloseSearchView = typeof CloseSearchView.Type;

/** Everything the search window shows for what is typed. */
export const SearchAnswerView = Schema.Struct({
  query: Schema.String,
  /** What each stretch of the text was read as, in the order it was typed. */
  parts: Schema.Array(
    Schema.Struct({ kind: SearchPartKind, start: Schema.Number, end: Schema.Number }),
  ),
  /** The words that were looked for. */
  words: Schema.Array(Schema.String),
  /**
   * What the name of a chat can have, when that is not just the words. Empty when the search asks
   * for more than a name.
   */
  nameWords: Schema.optional(Schema.String),
  /** The text with its last word finished, when that word starts a name. */
  completedQuery: Schema.optional(Schema.String),
  /** The person the text names. */
  person: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      email: Schema.optional(Schema.String),
      chatId: Schema.optional(Schema.String),
    }),
  ),
  groups: Schema.Array(
    Schema.Struct({ kind: SearchResultKind, results: Schema.Array(SearchResultView) }),
  ),
  /** Searches that do find something, when this one found nothing. */
  close: Schema.Array(CloseSearchView),
});
export type SearchAnswerView = typeof SearchAnswerView.Type;

/** Autocomplete contact option sourced from account-scoped `identity_endpoints`. */
export const ContactSuggestionView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.String,
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  sourceLabel: Schema.String,
});
export type ContactSuggestionView = typeof ContactSuggestionView.Type;
