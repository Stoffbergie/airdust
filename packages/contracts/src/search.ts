import * as Schema from "effect/Schema";

import { SourceKind } from "./accounts.ts";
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
  channels: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      source: Schema.Literals(["teams", "slack"]),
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
