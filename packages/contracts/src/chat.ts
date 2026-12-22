import * as Schema from "effect/Schema";

import { AvatarTint, AttachmentView } from "./inbox.ts";

/** Chat channel rendered in Sidebar and Chat List (Teams or Slack). */
export const ChatChannelView = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  source: Schema.Literals(["teams", "slack"]),
  workspaceName: Schema.String,
  name: Schema.String,
  topic: Schema.String,
  unread: Schema.Number,
  memberCount: Schema.Number,
});
export type ChatChannelView = typeof ChatChannelView.Type;

/** Direct message thread summary in Chat List. */
export const DirectMessageView = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  source: Schema.Literals(["teams", "slack"]),
  name: Schema.String,
  email: Schema.optional(Schema.String),
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  preview: Schema.String,
  time: Schema.String,
  unread: Schema.Number,
  presence: Schema.Literals(["online", "idle", "offline", "unknown"]),
});
export type DirectMessageView = typeof DirectMessageView.Type;

/** Reaction pill count on a chat message. */
export const ChatReactionView = Schema.Struct({
  emoji: Schema.String,
  key: Schema.optional(Schema.String),
  count: Schema.Number,
  meReacted: Schema.Boolean,
});
export type ChatReactionView = typeof ChatReactionView.Type;

/** Run of message text sharing one style. */
export const ChatTextSpan = Schema.Struct({
  text: Schema.String,
  bold: Schema.optional(Schema.Boolean),
  italic: Schema.optional(Schema.Boolean),
  strike: Schema.optional(Schema.Boolean),
  code: Schema.optional(Schema.Boolean),
  mention: Schema.optional(Schema.Boolean),
  href: Schema.optional(Schema.String),
});
export type ChatTextSpan = typeof ChatTextSpan.Type;

/** Part of a message shown as prose, as a quoted message, or as a code block. */
export const ChatBodyBlock = Schema.Struct({
  kind: Schema.Literals(["text", "quote", "code"]),
  spans: Schema.Array(ChatTextSpan),
});
export type ChatBodyBlock = typeof ChatBodyBlock.Type;

/** Single chat message inside a channel, DM, or thread drawer. */
export const ChatMessageView = Schema.Struct({
  id: Schema.String,
  channelId: Schema.String,
  parentId: Schema.optional(Schema.String),
  author: Schema.String,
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
  highlighted: Schema.Boolean,
  replyCount: Schema.Number,
  replierAvatars: Schema.Array(
    Schema.Struct({
      initials: Schema.String,
      tint: AvatarTint,
      avatarUrl: Schema.optional(Schema.String),
    }),
  ),
  reactions: Schema.Array(ChatReactionView),
  attachments: Schema.Array(AttachmentView),
  stagedNoSend: Schema.optional(Schema.Boolean),
});
export type ChatMessageView = typeof ChatMessageView.Type;

/** Member row inside the Channel Details inspector. */
export const ChannelMemberView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  email: Schema.optional(Schema.String),
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  isSelf: Schema.Boolean,
  presence: Schema.Literals(["online", "idle", "offline", "unknown"]),
  presenceObservedAt: Schema.optional(Schema.Number),
  dmId: Schema.optional(Schema.String),
});
export type ChannelMemberView = typeof ChannelMemberView.Type;

/** Right-hand Channel Details inspector payload. */
export const ChannelDetailsView = Schema.Struct({
  channelId: Schema.String,
  name: Schema.String,
  sourceLabel: Schema.String,
  topic: Schema.String,
  memberCount: Schema.Number,
  sharedFiles: Schema.Array(AttachmentView),
  members: Schema.Array(ChannelMemberView),
  /** True while Teams or Slack has messages from before the ones stored here. */
  hasOlderMessages: Schema.Boolean,
});
export type ChannelDetailsView = typeof ChannelDetailsView.Type;
